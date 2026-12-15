import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { runPublicEvalSuite } from '@openkyc/agents';
import { ADMIN_ROLES, EraseSubjectSchema, type EraseSubjectResponse } from '@openkyc/core';
import {
  agentRuns,
  auditEvents,
  enqueueJob,
  evidence,
  policies,
  verifyAuditLog,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { refusalResponse } from './action-response.ts';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { newestOfEach } from './config-versions.ts';
import { eraseSubject } from './erasure.ts';
import { createGuard, sessionAuth, type AppVariables } from './middleware.ts';

export function registerOpsRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);

  app.get('/api/v1/audit', guard({ scope: 'audit:read' }), async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, authCtx.tenantId))
        .orderBy(desc(auditEvents.seq))
        .limit(200),
    );
    return c.json({ events: rows });
  });

  app.get('/api/v1/audit/verify', guard({ scope: 'audit:read' }), async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.query('caseId') || undefined;
    const result = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      verifyAuditLog(tx, authCtx.tenantId, caseId),
    );
    return c.json(result);
  });

  app.get('/api/v1/agents', guard({ scope: 'cases:read' }), async (c) => {
    const authCtx = c.get('auth');
    const runs = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.tenantId, authCtx.tenantId))
        .orderBy(desc(agentRuns.startedAt))
        .limit(50),
    );
    return c.json({ runs });
  });

  app.post('/api/v1/agents/eval', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const report = await runPublicEvalSuite();
    return c.json(report);
  });

  app.get('/api/v1/retention', guard({ sessionOnly: true }), async (c) => {
    const authCtx = sessionAuth(c);
    const data = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const pols = await newestOfEach(tx, policies, authCtx.tenantId);
      const evs = await tx
        .select({ id: evidence.id, expiresAt: evidence.expiresAt })
        .from(evidence)
        .where(eq(evidence.tenantId, authCtx.tenantId));
      return {
        policies: pols.map((p) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          version: p.version,
          retention: p.config.retention,
        })),
        storedEvidenceCount: evs.length,
        expiringSoonCount: evs.filter(
          (e) => e.expiresAt && e.expiresAt.getTime() < Date.now() + 7 * 86_400_000,
        ).length,
      };
    });
    return c.json(data);
  });

  app.post('/api/v1/retention/purge', guard({ sessionOnly: true, roles: ADMIN_ROLES }), async (c) => {
    const authCtx = sessionAuth(c);
    const jobId = await enqueueJob(runtime.db, {
      type: 'retention.purge',
      tenantId: authCtx.tenantId,
      idempotencyKey: `purge:${authCtx.tenantId}:${new Date().toISOString().slice(0, 13)}`,
    });
    return c.json({ ok: true, jobId });
  });

  app.post(
    '/api/v1/subjects/:id/erase',
    guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const parsed = EraseSubjectSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'validation_error', issues: parsed.error.issues }, 400);
      const outcome = await eraseSubject(runtime, config.storage, authCtx.tenantId, c.req.param('id'), {
        userId: authCtx.userId,
        reason: parsed.data.reason,
      });
      if (!outcome.ok) return refusalResponse(c, outcome);
      return c.json<EraseSubjectResponse>({
        erased: true,
        caseCount: outcome.caseCount,
        fileCount: outcome.fileCount,
      });
    },
  );

  app.get('/api/health', async (c) => {
    try {
      await runtime.pool.query('SELECT 1');
      return c.json({ status: 'ok', deploymentMode: config.deploymentMode });
    } catch {
      return c.json({ status: 'degraded' }, 503);
    }
  });
}
