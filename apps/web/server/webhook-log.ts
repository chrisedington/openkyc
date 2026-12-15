import { and, desc, eq, inArray, max, notExists, or, sql } from 'drizzle-orm';
import { webhookDeliveryState, type WebhookDeliveryView, type WebhookSettingsView } from '@openkyc/core';
import { jobs, webhookDeliveries, webhooks, type TenantTx } from '@openkyc/db';

/** Deliveries shown, newest first. */
const DELIVERIES_SHOWN = 50;
const IN_FLIGHT = ['queued', 'running'] as const;

const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null);
export const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A delivery's id in the log: its job's, or, for an attempt recorded before jobs were linked, its own. */
const deliveryKey = sql<string>`coalesce(${webhookDeliveries.jobId}, ${webhookDeliveries.id})`;

/** The newest deliveries that have been tried, by their latest attempt. */
function newestTried(tx: TenantTx, tenantId: string) {
  const lastAt = max(webhookDeliveries.createdAt);
  return tx
    .select({ key: deliveryKey, lastAt })
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.tenantId, tenantId))
    .groupBy(deliveryKey)
    .orderBy(desc(lastAt))
    .limit(DELIVERIES_SHOWN);
}

/**
 * Deliveries no attempt has been recorded for yet: queued, or the first try under way. Those to an
 * endpoint removed since are left out: the worker skips them.
 */
function untried(tx: TenantTx, tenantId: string, endpointIds: string[]) {
  return tx
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.tenantId, tenantId),
        eq(jobs.type, 'webhook.deliver'),
        inArray(jobs.status, [...IN_FLIGHT]),
        inArray(sql<string>`${jobs.payload}->>'webhookId'`, endpointIds),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(webhookDeliveries)
            .where(and(eq(webhookDeliveries.tenantId, tenantId), eq(webhookDeliveries.jobId, jobs.id))),
        ),
      ),
    )
    .orderBy(desc(jobs.createdAt))
    .limit(DELIVERIES_SHOWN);
}

/** Every attempt of the given deliveries, newest first, with their job's standing. */
function attemptsOf(tx: TenantTx, tenantId: string, keys: string[]) {
  return tx
    .select({
      attempt: webhookDeliveries,
      jobStatus: jobs.status,
      jobRunAt: jobs.runAt,
      jobMaxAttempts: jobs.maxAttempts,
    })
    .from(webhookDeliveries)
    .leftJoin(jobs, and(eq(jobs.id, webhookDeliveries.jobId), eq(jobs.tenantId, tenantId)))
    .where(
      and(
        eq(webhookDeliveries.tenantId, tenantId),
        or(inArray(webhookDeliveries.jobId, keys), inArray(webhookDeliveries.id, keys)),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt));
}

type AttemptRow = Awaited<ReturnType<typeof attemptsOf>>[number];
type JobRow = Awaited<ReturnType<typeof untried>>[number];

/** One delivery from its attempts, newest first. */
function triedDelivery(id: string, group: [AttemptRow, ...AttemptRow[]]): WebhookDeliveryView {
  const [newest] = group;
  const body = recordOf(newest.attempt.payload);
  const attempts = group.map(({ attempt: a }) => ({
    id: a.id,
    attempt: a.attempts,
    ok: a.status === 'delivered',
    httpStatus: a.httpStatus,
    durationMs: a.durationMs,
    response: a.responsePreview ?? '',
    at: a.createdAt.toISOString(),
  }));
  const state = webhookDeliveryState({
    attempts: attempts.length,
    delivered: attempts.some((a) => a.ok),
    jobStatus: newest.jobStatus,
  });
  return {
    id,
    webhookId: newest.attempt.webhookId,
    event: newest.attempt.event,
    eventId: textOf(body['id']),
    referenceCode: textOf(body['referenceCode']),
    body,
    state,
    nextAttemptAt:
      state === 'retrying' && newest.jobStatus === 'queued' ? (newest.jobRunAt?.toISOString() ?? null) : null,
    maxAttempts: newest.jobMaxAttempts ?? attempts.length,
    attempts,
    lastAt: newest.attempt.createdAt.toISOString(),
  };
}

function waitingDelivery(job: JobRow): WebhookDeliveryView {
  const payload = recordOf(job.payload);
  const body = recordOf(payload['body']);
  return {
    id: job.id,
    webhookId: textOf(payload['webhookId']) ?? '',
    event: textOf(payload['event']) ?? '',
    eventId: textOf(body['id']),
    referenceCode: textOf(body['referenceCode']),
    body,
    state: 'waiting',
    nextAttemptAt: job.status === 'queued' ? job.runAt.toISOString() : null,
    maxAttempts: job.maxAttempts,
    attempts: [],
    lastAt: job.createdAt.toISOString(),
  };
}

/**
 * A workspace's webhook endpoints and its latest deliveries to them, each with all its attempts and
 * where it stands. Deliveries not yet tried come from the job queue, so a worker that is not
 * running shows as a queue rather than an empty log.
 */
export async function readWebhookSettings(tx: TenantTx, tenantId: string): Promise<WebhookSettingsView> {
  const endpoints = await tx
    .select({
      id: webhooks.id,
      url: webhooks.url,
      events: webhooks.events,
      active: webhooks.active,
      createdAt: webhooks.createdAt,
    })
    .from(webhooks)
    .where(eq(webhooks.tenantId, tenantId))
    .orderBy(desc(webhooks.createdAt));
  const endpointIds = endpoints.map((e) => e.id);

  const tried = await newestTried(tx, tenantId);
  const waiting = endpointIds.length > 0 ? await untried(tx, tenantId, endpointIds) : [];
  const newest = [
    ...tried.map((t) => ({ key: t.key, lastAt: t.lastAt?.getTime() ?? 0, job: null })),
    ...waiting.map((job) => ({ key: job.id, lastAt: job.createdAt.getTime(), job })),
  ]
    .toSorted((a, b) => b.lastAt - a.lastAt)
    .slice(0, DELIVERIES_SHOWN);

  const triedKeys = newest.flatMap((d) => (d.job ? [] : [d.key]));
  const groups = new Map<string, AttemptRow[]>();
  for (const row of triedKeys.length > 0 ? await attemptsOf(tx, tenantId, triedKeys) : []) {
    const key = row.attempt.jobId ?? row.attempt.id;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  return {
    webhooks: endpoints.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    deliveries: newest.flatMap(({ key, job }) => {
      if (job) return [waitingDelivery(job)];
      const group = groups.get(key);
      return group?.[0] ? [triedDelivery(key, group as [AttemptRow, ...AttemptRow[]])] : [];
    }),
  };
}

/** Whether a copy of this event is still queued or being sent: sending it again would send it twice. */
export async function eventInFlight(tx: TenantTx, tenantId: string, eventId: string): Promise<boolean> {
  const [found] = await tx
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.tenantId, tenantId),
        eq(jobs.type, 'webhook.deliver'),
        inArray(jobs.status, [...IN_FLIGHT]),
        sql`${jobs.payload}->'body'->>'id' = ${eventId}`,
      ),
    )
    .limit(1);
  return found !== undefined;
}

/** The newest attempt of a delivery, by the id the log gives it, with its job's status. */
export async function latestAttemptOf(tx: TenantTx, tenantId: string, id: string) {
  const [row] = await tx
    .select({ attempt: webhookDeliveries, jobStatus: jobs.status })
    .from(webhookDeliveries)
    .leftJoin(jobs, and(eq(jobs.id, webhookDeliveries.jobId), eq(jobs.tenantId, tenantId)))
    .where(
      and(
        eq(webhookDeliveries.tenantId, tenantId),
        or(eq(webhookDeliveries.jobId, id), eq(webhookDeliveries.id, id)),
      ),
    )
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(1);
  return row ?? null;
}
