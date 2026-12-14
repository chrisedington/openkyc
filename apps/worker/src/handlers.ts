import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { safeFetch, type StorageAdapter } from '@openkyc/adapters';
import { signWebhookPayload } from '@openkyc/core';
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
import { investigateCase, purgeExpiredEvidence, type PipelineOptions } from '@openkyc/pipeline';

export interface WorkerDeps {
  runtime: DbRuntime;
  pipeline: PipelineOptions;
  storage: StorageAdapter;
}

export async function handleJob(deps: WorkerDeps, job: ClaimedJob): Promise<void> {
  const { runtime } = deps;
  switch (job.type) {
    case 'case.investigate': {
      if (!job.tenantId || !job.caseId) return;
      const outcome = await investigateCase(runtime, deps.pipeline, job.tenantId, job.caseId);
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
      await executeWebhookDelivery(runtime, job.tenantId, job.payload);
      return;
    case 'retention.purge':
      if (!job.tenantId) return;
      await purgeExpiredEvidence(runtime, deps.storage, job.tenantId);
      return;
    default:
      return;
  }
}

async function executeWebhookDelivery(
  runtime: DbRuntime,
  tenantId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const webhookId = String(payload['webhookId'] ?? '');
  const eventName = String(payload['event'] ?? 'case.state_changed');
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
      attempts: 1,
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
