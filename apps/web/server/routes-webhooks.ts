import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  ADMIN_ROLES,
  assertSafeOutboundUrl,
  CASE_WEBHOOK_EVENT,
  generateOpaqueToken,
  WEBHOOK_EVENTS,
  WEBHOOK_TEST_EVENT,
  type WebhookTestEvent,
} from '@openkyc/core';
import {
  appendAuditEvent,
  enqueueJob,
  getOrCreateTenantDek,
  WEBHOOK_DELIVERY_ATTEMPTS,
  webhooks,
  withTenant,
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';
import type { OpenKycAuth } from './auth.ts';
import type { ServerConfig } from './config.ts';
import { createGuard, createRateLimiter, sessionAuth, userIdOf, type AppVariables } from './middleware.ts';
import { eventInFlight, latestAttemptOf, readWebhookSettings, recordOf } from './webhook-log.ts';

const notFound = { error: 'not_found', message: 'No such webhook endpoint in this workspace.' } as const;

/** An active endpoint of this workspace, or nothing. */
async function activeEndpoint(tx: TenantTx, tenantId: string, id: string) {
  const [endpoint] = await tx
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, tenantId), eq(webhooks.active, true)))
    .limit(1);
  return endpoint ?? null;
}

/**
 * Webhook endpoints, and the log of what was sent to them. Admins only: an endpoint receives every
 * case's status, and its secret signs what the business trusts.
 */
export function registerWebhookRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  auth: OpenKycAuth,
  config: ServerConfig,
): void {
  const guard = createGuard(runtime, auth);
  const admin = guard({ sessionOnly: true, roles: ADMIN_ROLES });
  // Per workspace, after the guard: a send costs its endpoint and its queue, whoever's address it came from.
  const sendLimiter = createRateLimiter(config)({
    name: 'webhook-send',
    max: 10,
    windowMs: 60_000,
    keyOf: (c) => sessionAuth(c).tenantId,
  });

  app.get('/api/v1/webhooks', admin, async (c) => {
    const { tenantId } = sessionAuth(c);
    return c.json(await withTenant(runtime.db, tenantId, (tx) => readWebhookSettings(tx, tenantId)));
  });

  app.post('/api/v1/webhooks', guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }), async (c) => {
    const authCtx = sessionAuth(c);
    const parsed = z
      .object({
        url: z.url(),
        events: z
          .array(z.enum([...WEBHOOK_EVENTS, '*']))
          .min(1)
          .default([CASE_WEBHOOK_EVENT]),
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
        actorUserId: userIdOf(authCtx),
        metadata: { webhookId: id, events: parsed.data.events },
      });
    });
    return c.json({ id, url: parsed.data.url, events: parsed.data.events, signingSecret }, 201);
  });

  // Removing an endpoint stops a business hearing about its cases, so it asks as much as adding one.
  app.delete(
    '/api/v1/webhooks/:id',
    guard({ sessionOnly: true, roles: ADMIN_ROLES, stepUp: true }),
    async (c) => {
      const authCtx = sessionAuth(c);
      const id = c.req.param('id');
      const removed = await withTenant(runtime.db, authCtx.tenantId, async (tx) => {
        const [gone] = await tx
          .delete(webhooks)
          .where(and(eq(webhooks.id, id), eq(webhooks.tenantId, authCtx.tenantId)))
          .returning({ id: webhooks.id });
        if (!gone) return false;
        await appendAuditEvent(tx, {
          tenantId: authCtx.tenantId,
          action: 'webhook.deleted',
          actorKind: 'operator',
          actorUserId: userIdOf(authCtx),
          metadata: { webhookId: id },
        });
        return true;
      });
      return removed ? c.json({ ok: true }) : c.json(notFound, 404);
    },
  );

  // A signed test event, sent by the worker exactly as a real one is, so it proves the whole path.
  // It is tried once: the person who asked is watching for the answer.
  app.post('/api/v1/webhooks/:id/test', admin, sendLimiter, async (c) => {
    const { tenantId } = sessionAuth(c);
    const jobId = await withTenant(runtime.db, tenantId, async (tx) => {
      const endpoint = await activeEndpoint(tx, tenantId, c.req.param('id'));
      if (!endpoint) return null;
      const body: WebhookTestEvent = {
        id: `evt_${randomUUID()}`,
        event: WEBHOOK_TEST_EVENT,
        occurredAt: new Date().toISOString(),
      };
      return enqueueJob(tx, {
        type: 'webhook.deliver',
        tenantId,
        payload: { webhookId: endpoint.id, event: WEBHOOK_TEST_EVENT, body },
        maxAttempts: 1,
      });
    });
    return jobId ? c.json({ id: jobId }, 202) : c.json(notFound, 404);
  });

  // The same event, with the same id, sent again: for a receiver that lost it or was down for longer
  // than the retries last. Receivers drop repeats by the event's id.
  app.post('/api/v1/webhooks/deliveries/:id/resend', admin, sendLimiter, async (c) => {
    const authCtx = sessionAuth(c);
    const { tenantId } = authCtx;
    const outcome = await withTenant(runtime.db, tenantId, async (tx) => {
      const latest = await latestAttemptOf(tx, tenantId, c.req.param('id'));
      if (!latest) return { refused: 404 } as const;
      const { attempt } = latest;
      const eventId = recordOf(attempt.payload)['id'];
      const inFlight =
        latest.jobStatus === 'queued' ||
        latest.jobStatus === 'running' ||
        (typeof eventId === 'string' && (await eventInFlight(tx, tenantId, eventId)));
      if (inFlight) return { refused: 409 } as const;
      if (!(await activeEndpoint(tx, tenantId, attempt.webhookId))) return { refused: 410 } as const;
      const jobId = await enqueueJob(tx, {
        type: 'webhook.deliver',
        tenantId,
        payload: { webhookId: attempt.webhookId, event: attempt.event, body: attempt.payload },
        maxAttempts: attempt.event === WEBHOOK_TEST_EVENT ? 1 : WEBHOOK_DELIVERY_ATTEMPTS,
      });
      await appendAuditEvent(tx, {
        tenantId,
        action: 'webhook.resent',
        actorKind: 'operator',
        actorUserId: userIdOf(authCtx),
        metadata: {
          webhookId: attempt.webhookId,
          event: attempt.event,
          resentFrom: c.req.param('id'),
          jobId,
        },
      });
      return { jobId } as const;
    });
    if ('jobId' in outcome) return c.json({ id: outcome.jobId }, 202);
    if (outcome.refused === 409) {
      return c.json(
        { error: 'still_retrying', message: 'This delivery, or a copy of it, is still being sent.' },
        409,
      );
    }
    if (outcome.refused === 410) {
      return c.json({ error: 'endpoint_gone', message: 'The endpoint it went to has been removed.' }, 410);
    }
    return c.json({ error: 'not_found', message: 'No such delivery in this workspace.' }, 404);
  });
}
