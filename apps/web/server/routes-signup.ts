import { and, count, eq } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { validatePlainTextName } from '@openkyc/core';
import { members, type DbRuntime } from '@openkyc/db';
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
  /** The terms address the person agreed to, or null when the form showed no terms. */
  acceptedTerms: z.string().max(2048).nullable().optional(),
  /** The privacy notice address the form showed, or null when it showed none. */
  privacyNotice: z.string().max(2048).nullable().optional(),
  /** The account the form was shown to. */
  accountEmail: z.string().max(320).optional(),
  /** One per form, sent with every try of it. */
  requestKey: z.string().uuid().optional(),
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
    const { workspaceName, name, acceptedTerms, privacyNotice, accountEmail, requestKey } = parsed.data;
    // A form left open while the browser signed in as someone else, or while the terms changed,
    // did not show what it would now record.
    if (accountEmail !== undefined && accountEmail.toLowerCase() !== user.email.toLowerCase()) {
      return refuse(c, {
        status: 409,
        error: 'account_changed',
        message: 'You signed in as someone else since this page opened. Check the account, then try again.',
      });
    }
    const shownChanged =
      (acceptedTerms !== undefined && acceptedTerms !== (signUp.termsUrl ?? null)) ||
      (privacyNotice !== undefined && privacyNotice !== (signUp.privacyUrl ?? null));
    if (shownChanged) {
      return refuse(c, {
        status: 409,
        error: 'terms_changed',
        message:
          'The terms or privacy notice changed since this page opened. Read them again, then agree to continue.',
      });
    }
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
    if (signUp.termsUrl && !acceptedTerms) {
      return refuse(c, { status: 400, error: 'terms_required', message: 'Agree to the terms to continue.' });
    }
    let result: { tenantId: string; created: boolean };
    try {
      result = await createOwnedWorkspace(runtime, {
        name: workspaceName,
        ownerUserId: user.userId,
        plan: workspacePlan(config.deploymentMode),
        sessionId: user.sessionId,
        maxOwned: signUp.maxWorkspacesPerUser,
        // Only an account without a name gets one here; changing a name is not this route's job.
        ...(needsName && name ? { ownerName: name } : {}),
        ...(requestKey ? { requestKey } : {}),
        // What the caller says it showed, checked above against the current addresses. A caller
        // that does not say which privacy notice it showed gets none recorded.
        auditMetadata: {
          plan: workspacePlan(config.deploymentMode),
          ...(acceptedTerms ? { termsAccepted: acceptedTerms } : {}),
          ...(privacyNotice ? { privacyNotice } : {}),
        },
      });
    } catch (error) {
      if (!(error instanceof WorkspaceLimitReached)) throw error;
      return refuse(c, {
        status: 409,
        error: 'workspace_limit',
        message: `You already own ${error.limit} workspaces, the most one person can have here.`,
      });
    }
    return c.json({ tenantId: result.tenantId }, result.created ? 201 : 200);
  });
}
