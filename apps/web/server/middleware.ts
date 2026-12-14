import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { hashSecret, type TenantRole } from '@openkyc/core';
import { apiKeys, members, sessions, stepUpConfirmations, type DbRuntime } from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';

export interface AuthContext {
  authType: 'session' | 'api_key';
  tenantId: string;
  userId?: string;
  sessionId?: string;
  userEmail?: string;
  userName?: string;
  role: TenantRole;
  scopes: string[];
}

export interface AppVariables {
  auth: AuthContext;
  requestId: string;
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
    if (!c.req.path.startsWith('/verify/')) {
      c.header('X-Frame-Options', 'DENY');
    }
    if (config.appEnv === 'production') {
      c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    }
  };
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimitMiddleware(options: { max: number; windowMs: number }): MiddlewareHandler {
  return async (c, next) => {
    const ip = c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
    const key = `${c.req.path.split('/').slice(0, 4).join('/')}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      rateBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
      await next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > options.max) {
      return c.json({ error: 'rate_limited', message: 'Too many requests. Please wait a moment.' }, 429);
    }
    await next();
  };
}

/**
 * Resolves tenant context strictly from the verified server-side session or SHA-256 API key.
 * Client-supplied tenant headers or IDs are never trusted.
 */
export function requireTenantAuth(
  runtime: DbRuntime,
  auth: OpenKycAuth,
  requiredScope?: string,
): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const authHeader = c.req.header('authorization') ?? '';
    if (authHeader.startsWith('Bearer okyc_')) {
      const token = authHeader.slice('Bearer '.length).trim();
      const tokenHash = hashSecret(token);
      const [keyRow] = await runtime.db
        .select()
        .from(apiKeys)
        .where(and(eq(apiKeys.keyHash, tokenHash), isNull(apiKeys.revokedAt)))
        .limit(1);

      if (!keyRow) {
        return c.json({ error: 'unauthorized', message: 'Invalid or revoked API key.' }, 401);
      }
      if (requiredScope && !keyRow.scopes.includes(requiredScope) && !keyRow.scopes.includes('*')) {
        return c.json(
          { error: 'forbidden', message: `API key missing required scope: ${requiredScope}` },
          403,
        );
      }
      await runtime.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyRow.id));

      c.set('auth', {
        authType: 'api_key',
        tenantId: keyRow.tenantId,
        role: 'admin',
        scopes: keyRow.scopes,
      });
      await next();
      return;
    }

    const sessionRes = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!sessionRes?.session || !sessionRes.user) {
      return c.json({ error: 'unauthorized', message: 'Authentication required.' }, 401);
    }

    // Re-verify active session exists in PostgreSQL on every request
    const [dbSession] = await runtime.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.id, sessionRes.session.id), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!dbSession) {
      return c.json({ error: 'unauthorized', message: 'Session has been revoked or expired.' }, 401);
    }

    const memberships = await runtime.db.select().from(members).where(eq(members.userId, sessionRes.user.id));
    if (memberships.length === 0) {
      return c.json({ error: 'no_workspace', message: 'User does not belong to any tenant workspace.' }, 403);
    }

    const activeOrgId = dbSession.activeOrganizationId;
    const membership = memberships.find((m) => m.organizationId === activeOrgId) ?? memberships[0];
    if (!membership) {
      return c.json({ error: 'forbidden', message: 'No active workspace membership.' }, 403);
    }

    c.set('auth', {
      authType: 'session',
      tenantId: membership.organizationId,
      userId: sessionRes.user.id,
      sessionId: dbSession.id,
      userEmail: sessionRes.user.email,
      userName: sessionRes.user.name,
      role: membership.role as TenantRole,
      scopes: ['*'],
    });
    await next();
  };
}

/**
 * Requires a recent (5-minute) step-up confirmation for sensitive changes such as
 * creating API keys, managing webhooks, changing roles, or exporting archives.
 */
export async function hasRecentStepUp(runtime: DbRuntime, authCtx: AuthContext): Promise<boolean> {
  if (authCtx.authType === 'api_key') return true;
  if (!authCtx.sessionId || !authCtx.userId) return false;

  const [recent] = await runtime.db
    .select()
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

export function requireRole(
  c: Context<{ Variables: AppVariables }>,
  allowed: readonly TenantRole[],
): Response | null {
  const authCtx = c.get('auth');
  if (!allowed.includes(authCtx.role)) {
    return c.json({ error: 'forbidden', message: 'Your role does not allow this action.' }, 403);
  }
  return null;
}
