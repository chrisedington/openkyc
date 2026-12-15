import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { safeFetch } from '@openkyc/adapters';
import { CASE_WEBHOOK_EVENT, signWebhookPayload } from '@openkyc/core';
import {
  appendAuditEvent,
  applyCaseTransition,
  getOrCreateTenantDek,
  webhookDeliveries,
  webhooks,
  withTenant,
  type ClaimedJob,
  type DbRuntime,
} from '@openkyc/db';
import {
  investigateCase,
  purgeExpiredCaseData,
  purgeExpiredEvidence,
  type PipelineDeps,
} from '@openkyc/pipeline';

export type WorkerDeps = PipelineDeps;

export async function handleJob(deps: WorkerDeps, job: ClaimedJob): Promise<void> {
  const { runtime } = deps;
  switch (job.type) {
    case 'case.investigate': {
      if (!job.tenantId || !job.caseId) return;
      const outcome = await investigateCase(deps, job.tenantId, job.caseId);
      console.info(
        JSON.stringify({
          event: 'worker.investigation',
          caseId: job.caseId,
          ...outcome,
        }),
      );
      return;
    }
    case 'timer.applicant_timeout':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'applicant_timed_out' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.investigation_timeout':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'investigation_timed_out' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.claim_lease':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await applyCaseTransition(
          tx,
          job.tenantId!,
          job.caseId!,
          { type: 'claim_expired' },
          { kind: 'scheduler' },
        );
      });
      return;
    case 'timer.review_sla':
    case 'timer.second_approval_sla':
      if (!job.tenantId || !job.caseId) return;
      await withTenant(runtime.db, job.tenantId, async (tx) => {
        await appendAuditEvent(tx, {
          tenantId: job.tenantId!,
          caseId: job.caseId!,
          action: `case.${job.type}_breached`,
          actorKind: 'scheduler',
          reason: `SLA alert triggered for ${job.type}`,
        });
      });
      return;
    case 'webhook.deliver':
      if (!job.tenantId) return;
      await executeWebhookDelivery(runtime, job.tenantId, job);
      return;
    case 'retention.purge': {
      if (!job.tenantId) return;
      // The second runs even if the first leaves items for the next run; the job then fails and retries.
      let leftOver: unknown;
      for (const purge of [purgeExpiredEvidence, purgeExpiredCaseData]) {
        try {
          await purge(runtime, deps.storage, job.tenantId);
        } catch (error) {
          leftOver ??= error;
        }
      }
      if (leftOver) throw leftOver;
      return;
    }
    default: {
      // A job no handler knows fails, and so shows, rather than counting as done.
      const unknown: never = job.type;
      throw new Error(`No handler for job type ${String(unknown)}.`);
    }
  }
}

async function executeWebhookDelivery(
  runtime: DbRuntime,
  tenantId: string,
  job: Pick<ClaimedJob, 'id' | 'attempts' | 'payload'>,
): Promise<void> {
  const { payload } = job;
  const webhookId = String(payload['webhookId'] ?? '');
  const eventName = String(payload['event'] ?? CASE_WEBHOOK_EVENT);
  const bodyObj = (payload['body'] ?? {}) as Record<string, unknown>;
  if (!webhookId) return;

  let deliveryFailureMessage: string | null = null;

  await withTenant(runtime.db, tenantId, async (tx) => {
    const [wh] = await tx
      .select()
      .from(webhooks)
      .where(and(eq(webhooks.id, webhookId), eq(webhooks.tenantId, tenantId), eq(webhooks.active, true)))
      .limit(1);
    if (!wh) return;

    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const secret = runtime.crypto.decryptString(dek, tenantId, wh.encryptedSecret);
    const rawBody = JSON.stringify(bodyObj);
    const timestampSec = Math.floor(Date.now() / 1000);
    const sigHeader = signWebhookPayload(secret, timestampSec, rawBody);

    let status = 'failed';
    let httpStatus: number | null = null;
    let preview = '';
    const started = performance.now();

    try {
      const res = await safeFetch(wh.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-OpenKYC-Event': eventName,
          'X-OpenKYC-Signature': sigHeader,
        },
        body: rawBody,
        timeoutMs: 8_000,
        // A receiver gives its final address; following a redirect would re-send the signed body elsewhere.
        maxRedirects: 0,
      });
      httpStatus = res.status;
      status = res.ok ? 'delivered' : 'failed';
      preview = res.text.slice(0, 300);
    } catch (err) {
      preview = err instanceof Error ? err.message.slice(0, 300) : 'Delivery error';
    }

    await tx.insert(webhookDeliveries).values({
      id: `whd_${randomUUID().slice(0, 12)}`,
      tenantId,
      webhookId: wh.id,
      event: eventName,
      payload: bodyObj,
      status,
      httpStatus,
      attempts: job.attempts,
      jobId: job.id,
      durationMs: Math.round(performance.now() - started),
      responsePreview: preview,
      deliveredAt: status === 'delivered' ? new Date() : null,
    });

    if (status !== 'delivered') {
      deliveryFailureMessage = `Webhook delivery failed with status ${httpStatus ?? 'network_error'}`;
    }
  });

  if (deliveryFailureMessage) {
    throw new Error(deliveryFailureMessage);
  }
}
