import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { runPublicEvalSuite } from '@openkyc/agents';
import { assertSafeOutboundUrl, generateOpaqueToken, verifyAuditChain } from '@openkyc/core';
import {
  agentRuns,
  appendAuditEvent,
  auditEvents,
  enqueueJob,
  evidence,
  getOrCreateTenantDek,
  invitations,
  members,
  policies,
  subjects,
  users,
  webhookDeliveries,
  webhooks,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { hasRecentStepUp, requireRole, requireTenantAuth, type AppVariables } from './middleware.ts';

export function registerOpsRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const authed = requireTenantAuth(runtime, auth);

  app.get('/api/v1/webhooks', authed, async (c) => {
    const authCtx = c.get('auth');
    const data = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const hooks = await tx
        .select({
          id: webhooks.id,
          url: webhooks.url,
          events: webhooks.events,
          active: webhooks.active,
          createdAt: webhooks.createdAt,
        })
        .from(webhooks)
        .where(eq(webhooks.tenantId, authCtx.tenantId))
        .orderBy(desc(webhooks.createdAt));
      const deliveries = await tx
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.tenantId, authCtx.tenantId))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(30);
      return { webhooks: hooks, deliveries };
    });
    return c.json(data);
  });

  app.post('/api/v1/webhooks', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    if (!(await hasRecentStepUp(runtime, authCtx))) {
      return c.json(
        { error: 'step_up_required', message: 'Confirm your identity to create a webhook.' },
        403,
      );
    }

    const parsed = z
      .object({
        url: z.url(),
        events: z.array(z.string()).default(['case.state_changed']),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'validation_error' }, 400);

    try {
      assertSafeOutboundUrl(parsed.data.url);
    } catch (err) {
      return c.json(
        { error: 'unsafe_url', message: err instanceof Error ? err.message : 'Blocked webhook URL.' },
        400,
      );
    }

    const signingSecret = `whsec_${generateOpaqueToken(24)}`;
    const id = `wh_${randomUUID().slice(0, 12)}`;

    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      await tx.insert(webhooks).values({
        id,
        tenantId: authCtx.tenantId,
        url: parsed.data.url,
        events: parsed.data.events,
        encryptedSecret: runtime.crypto.encryptString(dek, authCtx.tenantId, signingSecret),
        active: true,
      });
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'webhook.created',
        actorKind: 'operator',
        actorUserId: authCtx.userId ?? null,
        metadata: { webhookId: id, events: parsed.data.events },
      });
    });

    return c.json({ id, url: parsed.data.url, events: parsed.data.events, signingSecret }, 201);
  });

  app.delete('/api/v1/webhooks/:id', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    const id = c.req.param('id');
    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      await tx.delete(webhooks).where(and(eq(webhooks.id, id), eq(webhooks.tenantId, authCtx.tenantId)));
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'webhook.deleted',
        actorKind: 'operator',
        actorUserId: authCtx.userId ?? null,
        metadata: { webhookId: id },
      });
    });
    return c.json({ ok: true });
  });

  app.get('/api/v1/audit', authed, async (c) => {
    const authCtx = c.get('auth');
    const rows = await withTenant(runtime.db, authCtx.tenantId, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.tenantId, authCtx.tenantId))
        .orderBy(desc(auditEvents.createdAt))
        .limit(200),
    );
    return c.json({ events: rows });
  });

  app.get('/api/v1/audit/verify', authed, async (c) => {
    const authCtx = c.get('auth');
    const caseId = c.req.query('caseId');
    const result = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const rows = caseId
        ? await tx
            .select()
            .from(auditEvents)
            .where(and(eq(auditEvents.tenantId, authCtx.tenantId), eq(auditEvents.caseId, caseId)))
            .orderBy(auditEvents.createdAt)
        : await tx
            .select()
            .from(auditEvents)
            .where(eq(auditEvents.tenantId, authCtx.tenantId))
            .orderBy(auditEvents.createdAt);

      return verifyAuditChain(
        rows.map((a) => ({
          id: a.id,
          prevHash: a.prevHash,
          entryHash: a.entryHash,
          payload: {
            id: a.id,
            tenantId: a.tenantId,
            caseId: a.caseId,
            action: a.action,
            actorKind: a.actorKind,
            actorUserId: a.actorUserId,
            previousState: a.previousState,
            newState: a.newState,
            reason: a.reason,
            metadata: a.metadata,
            createdAt: a.createdAt.toISOString(),
          },
        })),
      );
    });
    return c.json(result);
  });

  app.get('/api/v1/agents', authed, async (c) => {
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

  app.post('/api/v1/agents/eval', authed, async (c) => {
    const report = await runPublicEvalSuite();
    return c.json(report);
  });

  app.get('/api/v1/retention', authed, async (c) => {
    const authCtx = c.get('auth');
    const data = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const pols = await tx.select().from(policies).where(eq(policies.tenantId, authCtx.tenantId));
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

  app.post('/api/v1/retention/purge', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    const jobId = await enqueueJob(runtime.db, {
      type: 'retention.purge',
      tenantId: authCtx.tenantId,
      idempotencyKey: `purge:${authCtx.tenantId}:${new Date().toISOString().slice(0, 13)}`,
    });
    return c.json({ ok: true, jobId });
  });

  app.post('/api/v1/subjects/:id/erase', authed, async (c) => {
    const roleErr = requireRole(c, ['owner', 'admin']);
    if (roleErr) return roleErr;
    const authCtx = c.get('auth');
    const subjectId = c.req.param('id');

    await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, authCtx.tenantId);
      await tx
        .update(subjects)
        .set({
          displayName: '[Erased Subject]',
          encryptedProfile: runtime.crypto.encryptJson(dek, authCtx.tenantId, {
            erased: true,
            erasedAt: new Date().toISOString(),
          }),
          updatedAt: new Date(),
        })
        .where(and(eq(subjects.id, subjectId), eq(subjects.tenantId, authCtx.tenantId)));
      await appendAuditEvent(tx, {
        tenantId: authCtx.tenantId,
        action: 'subject.erased',
        actorKind: 'operator',
        actorUserId: authCtx.userId ?? null,
        reason: 'Subject erasure request executed; decision records preserved.',
        metadata: { subjectId },
      });
    });
    return c.json({ ok: true });
  });

  app.get('/api/v1/team', authed, async (c) => {
    const authCtx = c.get('auth');
    const teamMembers = await runtime.db
      .select({
        id: members.id,
        userId: members.userId,
        role: members.role,
        name: users.name,
        email: users.email,
        twoFactorEnabled: users.twoFactorEnabled,
        createdAt: users.createdAt,
      })
      .from(members)
      .innerJoin(users, eq(members.userId, users.id))
      .where(eq(members.organizationId, authCtx.tenantId));

    const pendingInvites = await runtime.db
      .select()
      .from(invitations)
      .where(eq(invitations.organizationId, authCtx.tenantId));

    return c.json({ members: teamMembers, invitations: pendingInvites });
  });

  app.get('/api/health', async (c) => {
    try {
      await runtime.pool.query('SELECT 1');
      return c.json({ status: 'ok', deploymentMode: config.deploymentMode });
    } catch {
      return c.json({ status: 'degraded' }, 503);
    }
  });
}
