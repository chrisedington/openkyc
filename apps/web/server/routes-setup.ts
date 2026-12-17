import { randomUUID } from 'node:crypto';
import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  API_SCOPES,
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
  secondFactorOn,
  sessions,
  setupTokens,
  stepUpConfirmations,
  users,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import { codeDelivery, type ServerConfig } from './config.ts';
import {
  createGuard,
  createRateLimiter,
  hasRecentStepUp,
  sessionAuth,
  userIdOf,
  type AppVariables,
} from './middleware.ts';
import { withSetupClaimGrant } from './signup-policy.ts';
import { createOwnedWorkspace, workspacePlan } from './tenant-provision.ts';

const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

const ClaimSchema = z.object({
  setupToken: z.string().min(16).max(256),
  name: z.string().min(1).max(120),
  email: z.email(),
  password: z.string().min(8).max(128),
  workspaceName: z.string().min(1).max(120).default('Default Workspace'),
});

const CreateApiKeySchema = z.object({
  name: z.string().min(1).max(100),
  environment: z.enum(['live', 'test']).default('live'),
  scopes: z.array(z.enum(API_SCOPES)).min(1),
});

/** An instance is claimed once its first owner, the platform administrator, exists. */
async function isClaimed(runtime: DbRuntime): Promise<boolean> {
  const [admin] = await runtime.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.isPlatformAdmin, true))
    .limit(1);
  return Boolean(admin);
}

/**
 * Issues the single-use link that claims an unclaimed instance. `OPENKYC_SETUP_TOKEN` fixes the
 * token for unattended installs; otherwise a fresh one is generated and printed at each boot.
 */
export async function ensureInitialSetupLink(
  runtime: DbRuntime,
  config: ServerConfig,
): Promise<string | null> {
  if (await isClaimed(runtime)) return null;

  const rawToken = config.setupToken ?? generateOpaqueToken(32);
  await runtime.db
    .insert(setupTokens)
    .values({
      id: `stp_${randomUUID().slice(0, 12)}`,
      tokenHash: hashSecret(rawToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .onConflictDoUpdate({
      target: setupTokens.tokenHash,
      set: { expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), usedAt: null },
    });
  return appUrl(`/setup?token=${rawToken}`, config.appUrl);
}

export function registerSetupAndSecurityRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const limit = createRateLimiter(config);

  app.get('/api/setup/status', async (c) => {
    const claimed = await isClaimed(runtime);
    return c.json({
      claimed,
      deploymentMode: config.deploymentMode,
      registrationMode: config.registrationMode,
      passwordLoginEnabled: !config.disablePasswordLogin,
      googleEnabled: Boolean(config.googleClientId && config.googleClientSecret),
      codeDelivery: codeDelivery(config),
      devDemoHint: config.appEnv !== 'production',
      signUpOpen: config.signUp.open,
    });
  });

  app.post('/api/setup/claim', limit({ name: 'setup-claim', max: 10, windowMs: 60_000 }), async (c) => {
    if (await isClaimed(runtime)) {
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

    // The single-use token from the setup link proves the claimant can read the server's logs
    // or configuration. Marking it used in the same statement stops two claims racing.
    const [tokenRow] = await runtime.db
      .update(setupTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(setupTokens.tokenHash, hashSecret(parsed.data.setupToken)),
          isNull(setupTokens.usedAt),
          gt(setupTokens.expiresAt, new Date()),
        ),
      )
      .returning({ id: setupTokens.id });
    if (!tokenRow) {
      return c.json(
        { error: 'setup_token_invalid', message: 'That setup link is invalid, already used, or expired.' },
        401,
      );
    }

    const signUpRes = await withSetupClaimGrant(() =>
      auth.api.signUpEmail({
        body: {
          name: parsed.data.name.trim(),
          email: parsed.data.email.trim().toLowerCase(),
          password: parsed.data.password,
        },
        asResponse: true,
      }),
    );

    if (!signUpRes.ok) {
      // Give the token back so the owner can correct the form and try again.
      await runtime.db.update(setupTokens).set({ usedAt: null }).where(eq(setupTokens.id, tokenRow.id));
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

    const { tenantId } = await createOwnedWorkspace(runtime, {
      name: parsed.data.workspaceName.trim(),
      ownerUserId: createdUser.id,
      plan: workspacePlan(config.deploymentMode),
    });

    const response = c.json({ ok: true, tenantId, userId: createdUser.id }, 201);
    const setCookie = signUpRes.headers.get('set-cookie');
    if (setCookie) response.headers.set('set-cookie', setCookie);
    return response;
  });

  // Authenticated security & session routes
  const guard = createGuard(runtime, auth);

  app.get('/api/security/me', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    // Named columns: the row also holds the logo, which every page load does not need.
    const [org] = await runtime.db
      .select({
        id: organizations.id,
        name: organizations.name,
        slug: organizations.slug,
        brandColor: organizations.brandColor,
        plan: organizations.plan,
      })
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
    const twoFactorEnabled = authCtx.userId ? await secondFactorOn(runtime.db, authCtx.userId) : false;
    const userAccounts = authCtx.userId
      ? await runtime.db
          .select({ id: accounts.id, providerId: accounts.providerId })
          .from(accounts)
          .where(eq(accounts.userId, authCtx.userId))
      : [];
    const stepUpActive = await hasRecentStepUp(runtime.db, authCtx);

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
        twoFactorEnabled,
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
      canCreateWorkspace: config.signUp.open,
    });
  });

  app.post(
    '/api/security/switch-workspace',
    guard({ sessionOnly: true, choosesWorkspace: true }),
    async (c) => {
      const authCtx = sessionAuth(c);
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
    },
  );

  app.post(
    '/api/security/confirm',
    guard({ sessionOnly: true }),
    limit({ name: 'step-up', max: 15, windowMs: 60_000 }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const body = z
        .object({ method: z.enum(['password', 'recent_sign_in']), password: z.string().max(128).optional() })
        .safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: 'validation_error' }, 400);

      if (body.data.method === 'password') {
        if (!body.data.password) {
          return c.json({ error: 'invalid_credentials', message: 'Enter your password.' }, 400);
        }
        const verified = await auth.api
          .verifyPassword({ body: { password: body.data.password }, headers: c.req.raw.headers })
          .then(() => true)
          .catch(() => false);
        if (!verified) {
          return c.json({ error: 'invalid_credentials', message: 'That password is not correct.' }, 401);
        }
      } else {
        // People who sign in with a passkey or an emailed code confirm by signing in again: the
        // fresh session itself is the proof.
        const [current] = await runtime.db
          .select({ createdAt: sessions.createdAt })
          .from(sessions)
          .where(eq(sessions.id, authCtx.sessionId))
          .limit(1);
        if (!current || Date.now() - current.createdAt.getTime() > STEP_UP_WINDOW_MS) {
          return c.json({ error: 'sign_in_again', message: 'Sign in again to confirm it is you.' }, 401);
        }
      }

      const expiresAt = new Date(Date.now() + STEP_UP_WINDOW_MS);
      await runtime.db.insert(stepUpConfirmations).values({
        id: `sup_${randomUUID().slice(0, 12)}`,
        userId: authCtx.userId,
        sessionId: authCtx.sessionId,
        method: body.data.method,
        expiresAt,
      });
      return c.json({ ok: true, expiresAt: expiresAt.toISOString() });
    },
  );

  app.get('/api/security/sessions', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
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

  app.delete('/api/security/sessions/:id', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    if (!authCtx.userId) return c.json({ error: 'unauthorized' }, 401);
    const id = c.req.param('id');
    await runtime.db.delete(sessions).where(and(eq(sessions.id, id), eq(sessions.userId, authCtx.userId)));
    return c.json({ ok: true });
  });

  app.post('/api/security/sessions/revoke-others', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    if (!authCtx.userId || !authCtx.sessionId) return c.json({ error: 'unauthorized' }, 401);
    await runtime.db
      .delete(sessions)
      .where(and(eq(sessions.userId, authCtx.userId), ne(sessions.id, authCtx.sessionId)));
    return c.json({ ok: true });
  });

  app.delete('/api/security/methods/:id', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    const userId = authCtx.userId;
    if (!userId) return c.json({ error: 'unauthorized' }, 401);
    const id = c.req.param('id');
    return runtime.db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
      const remaining = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.userId, userId), ne(accounts.id, id)));
      const [verifiedKey] = await tx
        .select({ id: passkeys.id })
        .from(passkeys)
        .where(and(eq(passkeys.userId, userId), ne(passkeys.id, id), eq(passkeys.verifiedSignIn, true)))
        .limit(1);
      const usableAccount = remaining.some(
        (account) =>
          (account.providerId === 'credential' &&
            Boolean(account.password) &&
            !config.disablePasswordLogin) ||
          (account.providerId === 'google' && Boolean(config.googleClientId && config.googleClientSecret)),
      );
      if (!usableAccount && !verifiedKey) {
        return c.json(
          {
            error: 'last_sign_in_method',
            message: 'Keep another sign-in method or sign in with a remaining passkey first.',
          },
          400,
        );
      }
      await tx.delete(passkeys).where(and(eq(passkeys.id, id), eq(passkeys.userId, userId)));
      await tx.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
      return c.json({ ok: true });
    });
  });

  app.get('/api/v1/api-keys', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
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

  const keyMutationGuard = guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true });
  app.post('/api/v1/api-keys', keyMutationGuard, async (c) => {
    const authCtx = sessionAuth(c);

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
        createdByUserId: userIdOf(authCtx),
      });
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'api_key.created',
        actorKind: authCtx.authType === 'session' ? 'operator' : 'api',
        actorUserId: userIdOf(authCtx),
        metadata: { keyId: id, keyPrefix: generated.prefix, scopes: parsed.data.scopes },
      });
    });

    return c.json(
      { id, name: parsed.data.name, keyPrefix: generated.prefix, secret: generated.plaintext },
      201,
    );
  });

  app.delete('/api/v1/api-keys/:id', keyMutationGuard, async (c) => {
    const authCtx = sessionAuth(c);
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
        actorUserId: userIdOf(authCtx),
        metadata: { keyId: id },
      });
    });

    return c.json({ ok: true });
  });
}
