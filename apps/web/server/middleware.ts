import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { hashSecret, type ApiScope, type TenantRole } from '@openkyc/core';
import { apiKeys, members, sessions, stepUpConfirmations, type DbRuntime } from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';

interface AuthBase {
  tenantId: string;
}

export interface SessionAuth extends AuthBase {
  authType: 'session';
  userId: string;
  sessionId: string;
  userEmail: string;
  userName: string;
  role: TenantRole;
}

export interface ApiKeyAuth extends AuthBase {
  authType: 'api_key';
  apiKeyId: string;
  scopes: readonly string[];
}

export type AuthContext = SessionAuth | ApiKeyAuth;

export interface AppVariables {
  auth: AuthContext;
  requestId: string;
}

type AppContext = Context<{ Variables: AppVariables }>;

/**
 * What a route needs. A session must hold one of `roles` (any role when omitted); an API key
 * must hold `scope`. `sessionOnly` routes refuse every API key, and `stepUp` routes also need
 * the signed-in person to have confirmed their identity within the last five minutes.
 */
export interface AccessRule {
  scope?: ApiScope;
  roles?: readonly TenantRole[];
  sessionOnly?: boolean;
  stepUp?: boolean;
}

/** A strict policy for a single-page app that loads nothing from other origins. */
function contentSecurityPolicy(config: ServerConfig, path: string): string {
  const frameAncestors = path.startsWith('/verify/')
    ? ["'self'", ...config.embedAllowedOrigins].join(' ')
    : "'none'";
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}

export function securityHeadersMiddleware(config: ServerConfig): MiddlewareHandler {
  return async (c, next) => {
    const requestId = crypto.randomUUID();
    c.set('requestId', requestId);
    await next();
    c.header('X-Request-Id', requestId);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Permissions-Policy', 'camera=(self), geolocation=(), microphone=()');
    c.header('Cross-Origin-Opener-Policy', 'same-origin');
    c.header('Content-Security-Policy', contentSecurityPolicy(config, c.req.path));
    if (!c.req.path.startsWith('/verify/')) {
      c.header('X-Frame-Options', 'DENY');
    }
    if (config.appEnv === 'production' && config.appUrl.startsWith('https://')) {
      c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
  };
}

interface ConnInfoEnv {
  requestIP?: (req: Request) => { address: string } | null;
  incoming?: { socket?: { remoteAddress?: string } };
}

/**
 * The client's address. Forwarded headers are client-controlled, so they are read only when
 * `TRUST_PROXY_HOPS` says how many reverse proxies sit in front of the app; the entry that many
 * places from the right is the one the nearest trusted proxy saw.
 */
let warnedAboutProxy = false;

export function clientIp(c: Context, config: Pick<ServerConfig, 'trustProxyHops'>): string {
  if (config.trustProxyHops === 0 && !warnedAboutProxy && c.req.header('x-forwarded-for')) {
    warnedAboutProxy = true;
    console.warn(
      JSON.stringify({
        event: 'config.proxy_hint',
        message:
          'Requests carry X-Forwarded-For but TRUST_PROXY_HOPS is 0, so every client may share one rate limit. Set TRUST_PROXY_HOPS to the number of proxies in front of OpenKYC.',
      }),
    );
  }
  if (config.trustProxyHops > 0) {
    const chain = (c.req.header('x-forwarded-for') ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const candidate = chain[chain.length - config.trustProxyHops];
    if (candidate) return candidate;
  }
  const env = c.env as ConnInfoEnv | undefined;
  return env?.requestIP?.(c.req.raw)?.address ?? env?.incoming?.socket?.remoteAddress ?? 'unknown';
}

/** IPv6 clients usually control a whole /64, so they are limited by that prefix. */
export function rateLimitKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = ''] = ip.split('%');
  const groups = head.includes('::')
    ? (() => {
        const [left = '', right = ''] = head.split('::');
        const l = left ? left.split(':') : [];
        const r = right ? right.split(':') : [];
        return [...l, ...Array<string>(8 - l.length - r.length).fill('0'), ...r];
      })()
    : head.split(':');
  return `${groups.slice(0, 4).join(':')}::/64`;
}

/**
 * Fixed-window limiter keyed on route and client address. State is per process, which matches
 * the single web container of a self-hosted deployment. Expired windows are pruned; when the map
 * is full of live windows, new addresses share one overflow window rather than resetting anyone.
 */
export function createRateLimiter(config: Pick<ServerConfig, 'trustProxyHops'>) {
  const MAX_BUCKETS = 50_000;

  return (options: { name: string; max: number; windowMs: number }): MiddlewareHandler => {
    const buckets = new Map<string, { count: number; resetAt: number }>();
    let lastPrune = Date.now();

    function bucketFor(key: string, now: number): { count: number; resetAt: number } {
      let bucket = buckets.get(key);
      if (bucket && bucket.resetAt > now) return bucket;
      if (!bucket && buckets.size >= MAX_BUCKETS && now - lastPrune > 1000) {
        lastPrune = now;
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      }
      const target = !bucket && buckets.size >= MAX_BUCKETS ? '__overflow__' : key;
      bucket = buckets.get(target);
      if (bucket && bucket.resetAt > now) return bucket;
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(target, bucket);
      return bucket;
    }

    return async (c, next) => {
      const now = Date.now();
      const bucket = bucketFor(rateLimitKey(clientIp(c, config)), now);
      bucket.count += 1;
      if (bucket.count > options.max) {
        c.header('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
        return c.json({ error: 'rate_limited', message: 'Too many requests. Please wait a moment.' }, 429);
      }
      await next();
    };
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

async function resolveApiKey(runtime: DbRuntime, token: string): Promise<ApiKeyAuth | null> {
  const [keyRow] = await runtime.db
    .select()
    .from(apiKeys)
    .where(and(eq(apiKeys.keyHash, hashSecret(token)), isNull(apiKeys.revokedAt)))
    .limit(1);
  if (!keyRow) return null;
  await runtime.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyRow.id));
  return { authType: 'api_key', tenantId: keyRow.tenantId, apiKeyId: keyRow.id, scopes: keyRow.scopes };
}

async function resolveSession(
  runtime: DbRuntime,
  auth: OpenKycAuth,
  headers: Headers,
): Promise<SessionAuth | 'no_session' | 'no_workspace'> {
  const sessionRes = await auth.api.getSession({ headers });
  if (!sessionRes?.session || !sessionRes.user) return 'no_session';

  // Re-check the session row on every request so revocation takes effect at once.
  const [dbSession] = await runtime.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionRes.session.id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!dbSession) return 'no_session';

  const memberships = await runtime.db.select().from(members).where(eq(members.userId, sessionRes.user.id));
  const membership =
    memberships.find((m) => m.organizationId === dbSession.activeOrganizationId) ?? memberships[0];
  if (!membership) return 'no_workspace';

  return {
    authType: 'session',
    tenantId: membership.organizationId,
    userId: sessionRes.user.id,
    sessionId: dbSession.id,
    userEmail: sessionRes.user.email,
    userName: sessionRes.user.name,
    role: membership.role as TenantRole,
  };
}

/** True when the signed-in person confirmed their identity in the last five minutes. */
export async function hasRecentStepUp(runtime: DbRuntime, authCtx: SessionAuth): Promise<boolean> {
  const [recent] = await runtime.db
    .select({ id: stepUpConfirmations.id })
    .from(stepUpConfirmations)
    .where(
      and(
        eq(stepUpConfirmations.userId, authCtx.userId),
        eq(stepUpConfirmations.sessionId, authCtx.sessionId),
        gt(stepUpConfirmations.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(stepUpConfirmations.createdAt))
    .limit(1);
  return Boolean(recent);
}

export function apiKeyHasScope(authCtx: ApiKeyAuth, scope: ApiScope): boolean {
  return authCtx.scopes.includes('*') || authCtx.scopes.includes(scope);
}

/**
 * Authenticates the request and enforces `rule`. The tenant always comes from the verified
 * session or API key; nothing the client sends can choose it.
 */
export function createGuard(runtime: DbRuntime, auth: OpenKycAuth) {
  return (rule: AccessRule): MiddlewareHandler<{ Variables: AppVariables }> =>
    async (c, next) => {
      const authHeader = c.req.header('authorization') ?? '';
      if (authHeader.startsWith('Bearer okyc_')) {
        if (rule.sessionOnly || !rule.scope) {
          return c.json(
            { error: 'forbidden', message: 'This action needs a signed-in person, not an API key.' },
            403,
          );
        }
        const keyAuth = await resolveApiKey(runtime, authHeader.slice('Bearer '.length).trim());
        if (!keyAuth) {
          return c.json({ error: 'unauthorized', message: 'Invalid or revoked API key.' }, 401);
        }
        if (!apiKeyHasScope(keyAuth, rule.scope)) {
          return c.json(
            { error: 'forbidden', message: `This API key is missing the ${rule.scope} scope.` },
            403,
          );
        }
        c.set('auth', keyAuth);
        await next();
        return;
      }

      const session = await resolveSession(runtime, auth, c.req.raw.headers);
      if (session === 'no_session') {
        return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401);
      }
      if (session === 'no_workspace') {
        return c.json(
          { error: 'no_workspace', message: 'Your account is not a member of any workspace yet.' },
          403,
        );
      }
      if (rule.roles && !rule.roles.includes(session.role)) {
        return c.json({ error: 'forbidden', message: 'Your role does not allow this action.' }, 403);
      }
      if (rule.stepUp && !(await hasRecentStepUp(runtime, session))) {
        return c.json({ error: 'step_up_required', message: 'Confirm it is you to continue.' }, 403);
      }
      c.set('auth', session);
      await next();
    };
}

export type Guard = ReturnType<typeof createGuard>;

/** Narrows the request's auth to a signed-in person; use only behind a `sessionOnly` guard. */
export function sessionAuth(c: AppContext): SessionAuth {
  const authCtx = c.get('auth');
  if (authCtx.authType !== 'session') {
    throw new Error('sessionAuth() used on a route that accepts API keys.');
  }
  return authCtx;
}

/** The person or key behind a request, in the shape the audit log and state machine take. */
export function actorOf(authCtx: AuthContext): {
  kind: 'reviewer' | 'api';
  userId?: string;
  role?: TenantRole;
} {
  return authCtx.authType === 'session'
    ? { kind: 'reviewer', userId: authCtx.userId, role: authCtx.role }
    : { kind: 'api' };
}

/** The actor for operational actions (withdrawing a case) that people and keys may both take. */
export function operatorActorOf(authCtx: AuthContext): {
  kind: 'operator' | 'api';
  userId?: string;
  role?: TenantRole;
} {
  return authCtx.authType === 'session'
    ? { kind: 'operator', userId: authCtx.userId, role: authCtx.role }
    : { kind: 'api' };
}

/** The signed-in person's user ID, or null for an API key. */
export function userIdOf(authCtx: AuthContext): string | null {
  return authCtx.authType === 'session' ? authCtx.userId : null;
}
