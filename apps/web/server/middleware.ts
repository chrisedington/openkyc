import { isIP } from 'node:net';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import {
  WORKSPACE_CHANGED,
  WORKSPACE_HEADER,
  ACCOUNT_CHANGED,
  ACCOUNT_HEADER,
  hashSecret,
  type ApiScope,
  type TenantRole,
} from '@openkyc/core';
import { apiKeys, members, sessions, stepUpConfirmations, type DbRuntime, type OpenKycDb } from '@openkyc/db';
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
  /** The route chooses the session's workspace itself, so the one a page shows is not checked. */
  choosesWorkspace?: boolean;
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

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Refuses a write sent by a page on another origin. Session cookies are SameSite=Lax, which still
 * sends them from a sibling subdomain, and a plain-text form post needs no CORS preflight; the
 * browser names the sending page in `Origin`, so that is what is checked. A request without one
 * did not come from a page (an API client, a provider's callback) and is left to the route's own
 * authentication.
 */
export function sameOriginWrites(config: Pick<ServerConfig, 'trustedOrigins'>): MiddlewareHandler {
  const trusted = new Set(config.trustedOrigins);
  return async (c, next) => {
    const origin = c.req.header('origin');
    if (WRITES.has(c.req.method) && origin !== undefined && !trusted.has(origin)) {
      return c.json({ error: 'cross_origin', message: 'This request came from another site.' }, 403);
    }
    await next();
  };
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
    // A route serving a file sets a stricter policy of its own; keep it.
    if (!c.res.headers.has('Content-Security-Policy')) {
      c.header('Content-Security-Policy', contentSecurityPolicy(config, c.req.path));
    }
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

/**
 * The key a client is limited by, in canonical form so different spellings of one address share
 * a window. IPv4 addresses (including IPv4-mapped IPv6, which dual-stack servers report for IPv4
 * clients) are used whole; IPv6 clients usually control a whole /64, so they share one key.
 * Anything that is not an address shares a single key.
 */
export function rateLimitKey(raw: string): string {
  let ip = raw.trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed?.[1]) ip = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(':'));
  ip = ip.split('%')[0] ?? '';

  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  if (mapped?.[1]) ip = mapped[1];
  if (isIP(ip) === 4)
    return ip
      .split('.')
      .map((octet) => String(Number(octet)))
      .join('.');
  if (isIP(ip) !== 6) return 'invalid';

  const [left = '', right] = ip.split('::');
  const l = left ? left.split(':') : [];
  const r = right ? right.split(':') : [];
  const groups = right === undefined ? l : [...l, ...Array<string>(8 - l.length - r.length).fill('0'), ...r];
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

/**
 * Counts events in fixed windows per key, and says whether each is within `max`. State is per
 * process, which matches the single web container of a self-hosted deployment.
 *
 * Windows under their limit and windows at it are kept apart, each up to `capacity` keys, and
 * expired windows are pruned at most once a second. When the first set is full its oldest window
 * is dropped: sending new keys to a shared window instead would let a flood lock everyone new out.
 * A key at its limit is kept until its window ends, so new keys cannot reset a key that is held
 * back, and whether a key is held back does not depend on what else was counted. Only when
 * `capacity` keys are held back at once, which takes `capacity * max` events in one window, is the
 * key held back longest dropped.
 */
export function createWindowCounter(options: { max: number; windowMs: number; capacity?: number }) {
  const capacity = options.capacity ?? 50_000;
  type Bucket = { count: number; resetAt: number };
  /** Windows under their limit, oldest first. */
  const open = new Map<string, Bucket>();
  /** Windows at their limit, in the order they reached it. */
  const full = new Map<string, Bucket>();
  let lastPrune = 0;

  /** Makes room for one more key in `windows`, pruning expired windows first. */
  function makeRoom(windows: Map<string, Bucket>, now: number) {
    if (windows.size >= capacity && now - lastPrune >= 1000) {
      lastPrune = now;
      for (const set of [open, full]) for (const [k, b] of set) if (b.resetAt <= now) set.delete(k);
    }
    while (windows.size >= capacity) {
      const oldest = windows.keys().next().value;
      if (oldest === undefined) break;
      windows.delete(oldest);
    }
  }

  function bucketFor(key: string, now: number): Bucket {
    const existing = open.get(key) ?? full.get(key);
    if (existing && existing.resetAt > now) return existing;
    open.delete(key);
    full.delete(key);
    makeRoom(open, now);
    const fresh = { count: 0, resetAt: now + options.windowMs };
    open.set(key, fresh);
    return fresh;
  }

  /** Counts one more event for `key`. */
  return (key: string, now = Date.now()): { allowed: boolean; resetAt: number } => {
    const bucket = bucketFor(key, now);
    bucket.count += 1;
    if (bucket.count >= options.max && open.delete(key)) {
      makeRoom(full, now);
      full.set(key, bucket);
    }
    return { allowed: bucket.count <= options.max, resetAt: bucket.resetAt };
  };
}

export type WindowCounter = ReturnType<typeof createWindowCounter>;

/** Fixed-window limiter keyed on route and client address, by default. */
export function createRateLimiter(config: Pick<ServerConfig, 'trustProxyHops'>) {
  return (options: {
    name: string;
    max: number;
    windowMs: number;
    /** What the limit is per; the client's address unless given. */
    keyOf?: (c: Context) => string;
  }): MiddlewareHandler => {
    const count = createWindowCounter(options);
    return async (c, next) => {
      const now = Date.now();
      const { allowed, resetAt } = count(options.keyOf?.(c) ?? rateLimitKey(clientIp(c, config)), now);
      if (!allowed) {
        c.header('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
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

/** Someone signed in, whether or not they belong to a workspace yet. */
export interface SignedInUser {
  userId: string;
  sessionId: string;
  email: string;
  emailVerified: boolean;
  name: string;
  activeOrganizationId: string | null;
}

/**
 * The person behind a request's session cookie, or null. Only routes that work before someone
 * has a workspace, such as accepting an invitation, use this directly; the rest go through `guard`.
 */
export async function resolveSignedInUser(
  runtime: DbRuntime,
  auth: OpenKycAuth,
  headers: Headers,
): Promise<SignedInUser | null> {
  const sessionRes = await auth.api.getSession({ headers });
  if (!sessionRes?.session || !sessionRes.user) return null;

  // Re-check the session row on every request so revocation takes effect at once.
  const [dbSession] = await runtime.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, sessionRes.session.id), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!dbSession) return null;
  return {
    userId: sessionRes.user.id,
    sessionId: dbSession.id,
    email: sessionRes.user.email,
    emailVerified: Boolean(sessionRes.user.emailVerified),
    name: sessionRes.user.name,
    activeOrganizationId: dbSession.activeOrganizationId ?? null,
  };
}

/** The signed-in person in the workspace their session works in, or null if they are in none. */
async function sessionInWorkspace(runtime: DbRuntime, user: SignedInUser): Promise<SessionAuth | null> {
  const memberships = await runtime.db.select().from(members).where(eq(members.userId, user.userId));
  const membership =
    memberships.find((m) => m.organizationId === user.activeOrganizationId) ?? memberships[0];
  if (!membership) return null;

  return {
    authType: 'session',
    tenantId: membership.organizationId,
    userId: user.userId,
    sessionId: user.sessionId,
    userEmail: user.email,
    userName: user.name,
    role: membership.role as TenantRole,
  };
}

/** True when the signed-in person confirmed their identity in this session in the last five minutes. */
export async function hasRecentStepUp(
  db: OpenKycDb,
  authCtx: { userId: string; sessionId: string },
): Promise<boolean> {
  const [recent] = await db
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

      const user = await resolveSignedInUser(runtime, auth, c.req.raw.headers);
      if (!user) {
        return c.json({ error: 'unauthorized', message: 'Sign in to continue.' }, 401);
      }
      // A page names the account it was opened for. When another tab has signed the browser in as
      // someone else since, nothing on the page is theirs, so every request is refused, moving the
      // workspace back included. The name is only compared.
      const account = c.req.header(ACCOUNT_HEADER);
      if (account !== undefined && account !== user.userId) {
        return c.json(
          {
            error: ACCOUNT_CHANGED,
            message: 'Someone else signed in on this browser in another tab. Nothing was changed.',
          },
          409,
        );
      }
      const session = await sessionInWorkspace(runtime, user);
      if (!session) {
        return c.json(
          { error: 'no_workspace', message: 'Your account is not a member of any workspace yet.' },
          403,
        );
      }
      // A page names the workspace it shows. When the session has moved to another since, by
      // another tab or by a session replaced underneath it, acting would change one workspace while
      // the person looks at another, so the request is refused. The name is only compared.
      const shown = c.req.header(WORKSPACE_HEADER);
      if (shown !== undefined && shown !== session.tenantId && !rule.choosesWorkspace) {
        return c.json(
          {
            error: WORKSPACE_CHANGED,
            message: 'This browser moved to another workspace in another tab. Nothing was changed.',
          },
          409,
        );
      }
      if (rule.roles && !rule.roles.includes(session.role)) {
        return c.json({ error: 'forbidden', message: 'Your role does not allow this action.' }, 403);
      }
      if (rule.stepUp && !(await hasRecentStepUp(runtime.db, session))) {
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
