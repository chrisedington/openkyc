import { randomUUID } from 'node:crypto';
import { and, count, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  appUrl,
  generateApiKey,
  generateOpaqueToken,
  hashSecret,
  validatePasswordStrength,
  validatePlainTextName,
} from '@openkyc/core';
import {
  accounts,
  apiKeys,
  appendAuditEvent,
  members,
  organizations,
  passkeys,
  sessions,
  setupTokens,
  stepUpConfirmations,
  twoFactors,
  users,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import {
  hasRecentStepUp,
  rateLimitMiddleware,
  requireRole,
  requireTenantAuth,
  type AppVariables,
} from './middleware.ts';
import { createTenantWithDefaults } from './tenant-provision.ts';

const ClaimSchema = z.object({
  setupToken: z.string().optional(),
  name: z.string().min(1).max(120),
  email: z.email(),
  password: z.string().min(8).max(128),
  workspaceName: z.string().min(1).max(120).default('Default Workspace'),
});

const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  environment: z.enum(['live', 'test']).default('live'),
  scopes: z
    .array(
      z.enum([
        'cases:read',
        'cases:write',
        'cases:decide',
        'workflows:manage',
        'audit:read',
        'mcp:read',
        '*',
      ]),
    )
    .min(1),
});

export async function ensureInitialSetupLink(
  runtime: DbRuntime,
  config: ServerConfig,
): Promise<string | null> {
  const [userCount] = await runtime.db.select({ total: count() }).from(users);
  if ((userCount?.total ?? 0) > 0) return null;

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashSecret(rawToken);
  await runtime.db.insert(setupTokens).values({
    id: `stp_${randomUUID().slice(0, 12)}`,
    tokenHash,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  return appUrl(`/setup?token=${rawToken}`, config.appUrl);
}

export function registerSetupAndSecurityRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  app.get('/api/setup/status', async (c) => {
    const [userCount] = await runtime.db.select({ total: count() }).from(users);
    const claimed = (userCount?.total ?? 0) > 0;
    return c.json({
      claimed,
      deploymentMode: config.deploymentMode,
      registrationMode: config.registrationMode,
      passwordLoginEnabled: !config.disablePasswordLogin,
      googleEnabled: Boolean(config.googleClientId && config.googleClientSecret),
      mailTransport: config.mail.descriptor.id,
      devDemoHint: config.appEnv !== 'production',
    });
  });

  app.post('/api/setup/claim', rateLimitMiddleware({ max: 10, windowMs: 60_000 }), async (c) => {
    const [userCount] = await runtime.db.select({ total: count() }).from(users);
    if ((userCount?.total ?? 0) > 0) {
      return c.json(
        { error: 'setup_already_complete', message: 'This instance has already been set up.' },
        403,
      );
    }

    const parsed = ClaimSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);
    }

    const nameCheck = validatePlainTextName(parsed.data.name);
    if (!nameCheck.valid) return c.json({ error: 'invalid_name', message: nameCheck.reason }, 400);
    const wsCheck = validatePlainTextName(parsed.data.workspaceName);
    if (!wsCheck.valid) return c.json({ error: 'invalid_workspace_name', message: wsCheck.reason }, 400);
    const pwCheck = validatePasswordStrength(parsed.data.password);
    if (!pwCheck.valid) return c.json({ error: 'weak_password', message: pwCheck.reason }, 400);

    // Require valid single-use setup token in production
    if (config.appEnv === 'production' || parsed.data.setupToken) {
      if (!parsed.data.setupToken) {
        return c.json({ error: 'setup_token_invalid', message: 'A valid setup token is required.' }, 401);
      }
      const tokenHash = hashSecret(parsed.data.setupToken);
      const [tokenRow] = await runtime.db
        .select()
        .from(setupTokens)
        .where(
          and(
            eq(setupTokens.tokenHash, tokenHash),
            isNull(setupTokens.usedAt),
            gt(setupTokens.expiresAt, new Date()),
          ),
        )
        .limit(1);
      if (!tokenRow) {
        return c.json(
          { error: 'setup_token_invalid', message: 'That setup link is invalid, already used, or expired.' },
          401,
        );
      }
      await runtime.db.update(setupTokens).set({ usedAt: new Date() }).where(eq(setupTokens.id, tokenRow.id));
    }

    const signUpRes = await auth.api.signUpEmail({
      body: {
        name: parsed.data.name.trim(),
        email: parsed.data.email.trim().toLowerCase(),
        password: parsed.data.password,
      },
      asResponse: true,
    });

    if (!signUpRes.ok) {
      const errText = await signUpRes.text();
      return c.json({ error: 'setup_failed', message: errText }, 400);
    }

    const [createdUser] = await runtime.db
      .select()
      .from(users)
      .where(eq(users.email, parsed.data.email.trim().toLowerCase()))
      .limit(1);
    if (!createdUser) {
      return c.json({ error: 'setup_failed', message: 'Account creation did not persist.' }, 500);
    }

    await runtime.db
      .update(users)
      .set({ isPlatformAdmin: true, emailVerified: true })
      .where(eq(users.id, createdUser.id));

    const slug = `${
      parsed.data.workspaceName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'workspace'
    }-${randomUUID().slice(0, 4)}`;

    const tenantId = await createTenantWithDefaults(runtime, {
      name: parsed.data.workspaceName.trim(),
      slug,
      ownerUserId: createdUser.id,
      plan: config.deploymentMode === 'cloud' ? 'cloud_starter' : 'self_hosted',
    });

    await runtime.db.insert(members).values({
      id: `mem_${randomUUID().slice(0, 12)}`,
      organizationId: tenantId,
      userId: createdUser.id,
      role: 'owner',
    });

    await runtime.db
      .update(sessions)
      .set({ activeOrganizationId: tenantId })
      .where(eq(sessions.userId, createdUser.id));

    const response = c.json({ ok: true, tenantId, userId: createdUser.id }, 201);
    const setCookie = signUpRes.headers.get('set-cookie');
    if (setCookie) response.headers.set('set-cookie', setCookie);
    return response;
  });

  // Authenticated security & session routes
  const authed = requireTenantAuth(runtime, auth);

  app.get('/api/security/me', authed, async (c) => {
    const authCtx = c.get('auth');
    const [org] = await runtime.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, authCtx.tenantId))
      .limit(1);

    const userWorkspaces = authCtx.userId
      ? await runtime.db
          .select({
            id: organizations.id,
            name: organizations.name,
            slug: organizations.slug,
            role: members.role,
          })
          .from(members)
          .innerJoin(organizations, eq(members.organizationId, organizations.id))
          .where(eq(members.userId, authCtx.userId))
      : [];

    const userPasskeys = authCtx.userId
      ? await runtime.db.select().from(passkeys).where(eq(passkeys.userId, authCtx.userId))
      : [];
    const userTwoFactor = authCtx.userId
      ? await runtime.db
          .select({ id: twoFactors.id })
          .from(twoFactors)
          .where(eq(twoFactors.userId, authCtx.userId))
      : [];
    const userAccounts = authCtx.userId
      ? await runtime.db
          .select({ id: accounts.id, providerId: accounts.providerId })
          .from(accounts)
          .where(eq(accounts.userId, authCtx.userId))
      : [];
    const stepUpActive = await hasRecentStepUp(runtime, authCtx);

    return c.json({
      user: {
        id: authCtx.userId,
        email: authCtx.userEmail,
        name: authCtx.userName,
        role: authCtx.role,
      },
      tenant: org ?? null,
      workspaces: userWorkspaces,
      security: {
        twoFactorEnabled: userTwoFactor.length > 0,
        passkeys: userPasskeys.map((p) => ({
          id: p.id,
          name: p.name ?? 'Security key',
          deviceType: p.deviceType,
          backedUp: p.backedUp,
          createdAt: p.createdAt,
        })),
        methods: userAccounts,
        stepUpActive,
      },
      deploymentMode: config.deploymentMode,
    });
  });

  app.post('/api/security/switch-workspace', authed, async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId || !authCtx.sessionId) {
      return c.json({ error: 'session_required' }, 400);
    }
    const body = z
      .object({ organizationId: z.string().min(1) })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'validation_error' }, 400);

    const [membership] = await runtime.db
      .select()
      .from(members)
      .where(and(eq(members.userId, authCtx.userId), eq(members.organizationId, body.data.organizationId)))
      .limit(1);
    if (!membership) {
      return c.json({ error: 'forbidden', message: 'Not a member of that workspace.' }, 403);
    }

    await runtime.db
      .update(sessions)
      .set({ activeOrganizationId: membership.organizationId })
      .where(eq(sessions.id, authCtx.sessionId));

    return c.json({ ok: true, tenantId: membership.organizationId, role: membership.role });
  });

  app.post('/api/security/confirm', authed, rateLimitMiddleware({ max: 15, windowMs: 60_000 }), async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId || !authCtx.sessionId) {
      return c.json({ error: 'session_required' }, 400);
    }
    const body = z
      .object({ method: z.enum(['password', 'passkey', 'session_fresh']), password: z.string().optional() })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: 'validation_error' }, 400);

    if (body.data.method === 'password') {
      if (!body.data.password || !authCtx.userEmail) {
        return c.json({ error: 'invalid_credentials', message: 'Password is required.' }, 400);
      }
      const verifyRes = await auth.api.signInEmail({
        body: { email: authCtx.userEmail, password: body.data.password },
        asResponse: true,
      });
      if (!verifyRes.ok) {
        return c.json({ error: 'invalid_credentials', message: 'Password confirmation failed.' }, 401);
      }
    }

    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await runtime.db.insert(stepUpConfirmations).values({
      id: `sup_${randomUUID().slice(0, 12)}`,
      userId: authCtx.userId,
      sessionId: authCtx.sessionId,
      method: body.data.method,
      expiresAt,
    });
    return c.json({ ok: true, expiresAt: expiresAt.toISOString() });
  });

  app.get('/api/security/sessions', authed, async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId) return c.json({ sessions: [] });
    const rows = await runtime.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, authCtx.userId), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.updatedAt));
    return c.json({
      sessions: rows.map((s) => ({
        id: s.id,
        ipAddress: s.ipAddress,
        userAgent: s.userAgent,
        isCurrent: s.id === authCtx.sessionId,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        expiresAt: s.expiresAt,
      })),
    });
  });

  app.delete('/api/security/sessions/:id', authed, async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId) return c.json({ error: 'unauthorized' }, 401);
    const id = c.req.param('id');
    await runtime.db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, authCtx.userId)));
    return c.json({ ok: true });
  });

  app.post('/api/security/sessions/revoke-others', authed, async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId || !authCtx.sessionId) return c.json({ error: 'unauthorized' }, 401);
    await runtime.db
      .delete(sessions)
      .where(and(eq(sessions.userId, authCtx.userId), ne(sessions.id, authCtx.sessionId)));
    return c.json({ ok: true });
  });

  app.delete('/api/security/methods/:id', authed, async (c) => {
    const authCtx = c.get('auth');
    if (!authCtx.userId) return c.json({ error: 'unauthorized' }, 401);
    const allAccounts = await runtime.db.select().from(accounts).where(eq(accounts.userId, authCtx.userId));
    const allPasskeys = await runtime.db.select().from(passkeys).where(eq(passkeys.userId, authCtx.userId));
    if (allAccounts.length + allPasskeys.length <= 1) {
      return c.json(
        { error: 'last_sign_in_method', message: 'Cannot remove your last remaining sign-in method.' },
        400,
      );
    }
    const id = c.req.param('id');
    await runtime.db.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, authCtx.userId)));
    await runtime.db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, authCtx.userId)));
    return c.json({ ok: true });
  });

  app.get('/api/v1/api-keys', authed, async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select({
          id: apiKeys.id,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          scopes: apiKeys.scopes,
          lastUsedAt: apiKeys.lastUsedAt,
          revokedAt: apiKeys.revokedAt,
          createdAt: apiKeys.createdAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.tenantId, authCtx.tenantId))
        .orderBy(desc(apiKeys.createdAt)),
    );
    return c.json({ apiKeys: rows });
  });

  app.post('/api/v1/api-keys', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    if (!(await hasRecentStepUp(runtime, authCtx))) {
      return c.json(
        { error: 'step_up_required', message: 'Confirm your identity to create an API key.' },
        403,
      );
    }

    const parsed = CreateApiKeySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const generated = generateApiKey(parsed.data.environment);
    const id = `key_${randomUUID().slice(0, 12)}`;

    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      await tx.insert(apiKeys).values({
        id,
        tenantId: authCtx.tenantId,
        name: parsed.data.name,
        keyPrefix: generated.prefix,
        keyHash: generated.hash,
        scopes: parsed.data.scopes,
        createdByUserId: authCtx.userId ?? null,
      });
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'api_key.created',
        actorKind: authCtx.authType === 'session' ? 'operator' : 'api',
        actorUserId: authCtx.userId ?? null,
        metadata: { keyId: id, keyPrefix: generated.prefix, scopes: parsed.data.scopes },
      });
    });

    return c.json(
      { id, name: parsed.data.name, keyPrefix: generated.prefix, secret: generated.plaintext },
      201,
    );
  });

  app.delete('/api/v1/api-keys/:id', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    const id = c.req.param('id');

    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      await tx
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, id), eq(apiKeys.tenantId, authCtx.tenantId)));
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'api_key.revoked',
        actorKind: 'operator',
        actorUserId: authCtx.userId ?? null,
        metadata: { keyId: id },
      });
    });

    return c.json({ ok: true });
  });
}
