import { and, eq, isNotNull, lt } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import { WEBHOOK_DELIVERY_LOG_DAYS } from '@openkyc/core';
import {
  appendAuditEvent,
  enqueueJob,
  evidence,
  webhookDeliveries,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';

/**
 * Queues a purge for each workspace that holds files past their retention date. The worker calls
 * this on a timer, so files go on time without anyone asking. A workspace whose purge is already
 * queued or running gets no second one.
 */
export async function enqueueDueRetentionPurges(runtime: DbRuntime, now: Date = new Date()): Promise<number> {
  const due = await runtime.db
    .selectDistinct({ tenantId: evidence.tenantId })
    .from(evidence)
    .where(and(isNotNull(evidence.expiresAt), lt(evidence.expiresAt, now)));
  for (const { tenantId } of due) {
    await enqueueJob(runtime.db, {
      type: 'retention.purge',
      tenantId,
      idempotencyKey: `retention.purge:${tenantId}`,
    });
  }
  return due.length;
}

/**
 * Deletes webhook delivery attempts older than the console's delivery log shows. They hold no
 * personal data, but a failing endpoint adds up to thirty a case, and nothing reads them after.
 */
export async function pruneWebhookDeliveries(runtime: DbRuntime, now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - WEBHOOK_DELIVERY_LOG_DAYS * 86_400_000);
  const removed = await runtime.db
    .delete(webhookDeliveries)
    .where(lt(webhookDeliveries.createdAt, before))
    .returning({ id: webhookDeliveries.id });
  return removed.length;
}

/**
 * Deletes evidence past its retention date: the stored file first, then the encrypted payload
 * and metadata. The evidence row stays so citations and the audit trail still resolve.
 *
 * Each item is its own transaction, so one failed storage call cannot undo items already
 * purged; the failed item stays expired and the next run picks it up. Deleting a file that is
 * already gone succeeds in every storage adapter, which makes a retry safe.
 */
export async function purgeExpiredEvidence(
  runtime: DbRuntime,
  storage: StorageAdapter,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ purged: number; failed: number }> {
  const expired = await withTenant(runtime.db, tenantId, (tx) =>
    tx
      .select({ id: evidence.id })
      .from(evidence)
      .where(
        and(eq(evidence.tenantId, tenantId), isNotNull(evidence.expiresAt), lt(evidence.expiresAt, now)),
      ),
  );

  let purged = 0;
  let failed = 0;
  for (const { id } of expired) {
    try {
      const done = await withTenant(runtime.db, tenantId, async (tx) => {
        const [row] = await tx
          .select({ storageKey: evidence.storageKey, expiresAt: evidence.expiresAt })
          .from(evidence)
          .where(and(eq(evidence.id, id), eq(evidence.tenantId, tenantId)))
          .for('update', { skipLocked: true });
        if (!row?.expiresAt || row.expiresAt >= now) return false;
        if (row.storageKey) await storage.deleteObject(row.storageKey);
        await tx
          .update(evidence)
          .set({
            encryptedPayload: null,
            storageKey: null,
            sha256: null,
            expiresAt: null,
            metadata: { purged: true, purgedAt: now.toISOString() },
          })
          .where(and(eq(evidence.id, id), eq(evidence.tenantId, tenantId)));
        return true;
      });
      if (done) purged++;
    } catch (error) {
      failed++;
      console.error(
        JSON.stringify({
          event: 'retention.purge_item_failed',
          tenantId,
          evidenceId: id,
          error: error instanceof Error ? error.message : 'unknown',
        }),
      );
    }
  }

  if (purged > 0 || failed > 0) {
    await withTenant(runtime.db, tenantId, (tx) =>
      appendAuditEvent(tx, {
        tenantId,
        action: 'retention.purge_completed',
        actorKind: 'scheduler',
        reason: `Purged ${purged} expired evidence item(s) under the tenant's retention policy.`,
        metadata: { purged, failed },
      }),
    );
  }
  if (failed > 0) throw new Error(`Retention purge left ${failed} item(s) for the next run.`);
  return { purged, failed };
}
