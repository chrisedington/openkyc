import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { ADMIN_ROLES } from '@openkyc/core';
import { applyCaseTransition, cases, withTenant, type DbRuntime } from '@openkyc/db';
import { applicantFilesStored, runInvestigation } from '@openkyc/pipeline';
import { actionResponse } from './action-response.ts';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { actorOf, createGuard, sessionAuth, type AppVariables } from './middleware.ts';

const RerunSchema = z.object({ reason: z.string().trim().max(1000).optional() });

/**
 * Running a case's checks again (decision 0041): an owner or admin sends a case waiting in the
 * queue back through the investigation, with its identity photos read afresh and the providers set
 * up now. The case is the session's workspace's, never one the client names elsewhere.
 */
export function registerCaseRerunRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  app.post('/api/v1/cases/:id/rerun', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const caseId = c.req.param('id');
    // No body means no reason; a body that is not JSON is refused rather than read as none.
    const text = await c.req.text();
    let body: unknown = {};
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        return c.json({ error: 'validation_error', message: 'The body is not valid JSON.' }, 400);
      }
    }
    const parsed = RerunSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);

    const moved = await withTenant(runtime.db, authCtx.tenantId, async (tx) =>
      applyCaseTransition(
        tx,
        authCtx.tenantId,
        caseId,
        {
          type: 'rerun_requested',
          reason: parsed.data.reason,
          uploadsAvailable: await applicantFilesStored(tx, authCtx.tenantId, caseId),
        },
        actorOf(authCtx),
      ),
    );
    if (!moved.ok || !config.inlineWorkerEnabled) return actionResponse(c, moved);

    // Without a separate worker, the run happens here, as it does for a submission.
    await runInvestigation(
      { runtime, pipeline: config.pipeline, storage: config.storage },
      authCtx.tenantId,
      caseId,
      { rerun: true },
    );
    const [now] = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select({ state: cases.state })
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, authCtx.tenantId))),
    );
    return actionResponse(c, { ok: true, state: now?.state ?? moved.state });
  });
}
