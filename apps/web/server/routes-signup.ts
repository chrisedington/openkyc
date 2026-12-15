import { and, count, eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { validatePlainTextName } from '@openkyc/core';
import { appendAuditEvent, members, users, withTenant, type DbRuntime } from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import {
  createRateLimiter,
  resolveSignedInUser,
  type AppVariables,
  type SignedInUser,
} from './middleware.ts';
import { createOwnedWorkspace, WorkspaceLimitReached, workspacePlan } from './tenant-provision.ts';

const CreateBody = z.object({
  workspaceName: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(80).optional(),
  acceptTerms: z.boolean().optional(),
});

type Refusal = { status: 400 | 401 | 403 | 409; error: string; message: string };
const refuse = (c: Context, r: Refusal) => c.json({ error: r.error, message: r.message }, r.status);

/**
 * Self-service sign-up, in cloud mode: a person who proved their address by an emailed code (or a
 * verified Google account) creates a workspace and owns it. Each workspace is a tenant of its own,
 * with its own key, API keys and webhooks. Self-hosted servers grow by invitation instead.
 */
export function registerSignUpRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const { signUp } = config;
  const createLimit = createRateLimiter(config)({ name: 'workspace-create', max: 10, windowMs: 60 * 60_000 });

  const ownedCount = async (userId: string) => {
    const [row] = await runtime.db
      .select({ n: count() })
      .from(members)
      .where(and(eq(members.userId, userId), eq(members.role, 'owner')));
    return row?.n ?? 0;
  };

  /** Who is signing up, or why they cannot create a workspace now. */
  const signedIn = async (c: Context): Promise<SignedInUser | Refusal> => {
    if (!signUp.open) {
      return {
        status: 403,
        error: 'sign_up_closed',
        message: 'This server does not take sign-ups. Ask an administrator to invite you.',
      };
    }
    const user = await resolveSignedInUser(runtime, auth, c.req.raw.headers);
    if (!user) return { status: 401, error: 'unauthorized', message: 'Sign in to create a workspace.' };
    if (!user.emailVerified) {
      return {
        status: 403,
        error: 'email_unverified',
        message: 'Confirm your address first: sign in with a code emailed to you.',
      };
    }
    return user;
  };

  app.get('/api/workspaces/new', async (c) => {
    const user = await signedIn(c);
    if ('status' in user) return refuse(c, user);
    return c.json({
      email: user.email,
      needsName: !user.name.trim(),
      owned: await ownedCount(user.userId),
      limit: signUp.maxWorkspacesPerUser,
      termsUrl: signUp.termsUrl ?? null,
      privacyUrl: signUp.privacyUrl ?? null,
    });
  });

  app.post('/api/workspaces', createLimit, async (c) => {
    const user = await signedIn(c);
    if ('status' in user) return refuse(c, user);

    const parsed = CreateBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return refuse(c, { status: 400, error: 'validation_error', message: 'Name your workspace.' });
    }
    const { workspaceName, name, acceptTerms } = parsed.data;
    const workspaceCheck = validatePlainTextName(workspaceName);
    if (!workspaceCheck.valid) {
      return refuse(c, {
        status: 400,
        error: 'invalid_workspace_name',
        message: workspaceCheck.reason ?? 'Use plain text.',
      });
    }
    const needsName = !user.name.trim();
    if (needsName && !name) {
      return refuse(c, {
        status: 400,
        error: 'name_required',
        message: 'Add your name, as teammates will see it.',
      });
    }
    if (needsName && name) {
      const nameCheck = validatePlainTextName(name);
      if (!nameCheck.valid) {
        return refuse(c, {
          status: 400,
          error: 'invalid_name',
          message: nameCheck.reason ?? 'Use plain text.',
        });
      }
    }
    if (signUp.termsUrl && acceptTerms !== true) {
      return refuse(c, { status: 400, error: 'terms_required', message: 'Agree to the terms to continue.' });
    }
    let tenantId: string;
    try {
      tenantId = await createOwnedWorkspace(runtime, {
        name: workspaceName,
        ownerUserId: user.userId,
        plan: workspacePlan(config.deploymentMode),
        sessionId: user.sessionId,
        maxOwned: signUp.maxWorkspacesPerUser,
      });
    } catch (error) {
      if (!(error instanceof WorkspaceLimitReached)) throw error;
      return refuse(c, {
        status: 409,
        error: 'workspace_limit',
        message: `You already own ${error.limit} workspaces, the most one person can have here.`,
      });
    }
    // Only an account without a name gets one here; changing a name is not this route's job.
    if (needsName && name) await runtime.db.update(users).set({ name }).where(eq(users.id, user.userId));
    await withTenant(runtime.db, tenantId, (tx) =>
      appendAuditEvent(tx, {
        tenantId,
        action: 'workspace.created',
        actorKind: 'user',
        actorUserId: user.userId,
        metadata: {
          plan: workspacePlan(config.deploymentMode),
          ...(signUp.termsUrl ? { termsAccepted: signUp.termsUrl } : {}),
          ...(signUp.privacyUrl ? { privacyNotice: signUp.privacyUrl } : {}),
        },
      }),
    );
    return c.json({ tenantId }, 201);
  });
}
