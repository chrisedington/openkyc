import { and, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import { FINAL_CASE_STATES, plural, WEBHOOK_DELIVERY_LOG_DAYS } from '@openkyc/core';
import {
  appendAuditEvent,
  cases,
  deleteFinishedJobs,
  enqueueJob,
  evidence,
  webhookDeliveries,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { caseFiles, removeCaseData, removeSubjectData, subjectStillNeeded } from './redact.ts';

/**
 * Queues a purge for each workspace that holds files, or closed cases, past their retention date.
 * The worker calls this on a timer, so data goes on time without anyone asking. A workspace whose
 * purge is already queued or running gets no second one.
 */
export async function enqueueDueRetentionPurges(runtime: DbRuntime, now: Date = new Date()): Promise<number> {
  const files = await runtime.db
    .selectDistinct({ tenantId: evidence.tenantId })
    .from(evidence)
    .where(and(isNotNull(evidence.expiresAt), lt(evidence.expiresAt, now)));
  const closed = await runtime.db
    .selectDistinct({ tenantId: cases.tenantId })
    .from(cases)
    .where(and(isNotNull(cases.dataRetainedUntil), lt(cases.dataRetainedUntil, now)));
  const due = [...new Set([...files, ...closed].map((row) => row.tenantId))].map((tenantId) => ({
    tenantId,
  }));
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
 * Deletes jobs that finished longer ago than the delivery log keeps attempts. A webhook job holds the
 * event it sent, the case's metadata included, and nothing runs or reads a finished job again. A job
 * finishes after its last attempt is logged, so by then the log shows no attempt of it.
 */
export async function pruneFinishedJobs(runtime: DbRuntime, now: Date = new Date()): Promise<number> {
  return deleteFinishedJobs(runtime.db, new Date(now.getTime() - WEBHOOK_DELIVERY_LOG_DAYS * 86_400_000));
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
        reason: `Purged ${plural(purged, 'expired evidence item', 'expired evidence items')} under the tenant's retention policy.`,
        metadata: { purged, failed },
      }),
    );
  }
  if (failed > 0)
    throw new Error(`Retention purge left ${plural(failed, 'item', 'items')} for the next run.`);
  return { purged, failed };
}

/**
 * Removes what closed cases hold about a person once their policy's period after closing has
 * passed, as erasure does, and keeps the record of what was decided and the audit log. The person
 * or business goes too once none of their cases is open or still holds their data.
 *
 * Each case is its own transaction, files first, so a failed one stays due for the next run.
 */
export async function purgeExpiredCaseData(
  runtime: DbRuntime,
  storage: StorageAdapter,
  tenantId: string,
  now: Date = new Date(),
): Promise<{ removed: number; failed: number }> {
  const due = await withTenant(runtime.db, tenantId, (tx) =>
    tx
      .select({ id: cases.id })
      .from(cases)
      .where(
        and(
          eq(cases.tenantId, tenantId),
          inArray(cases.state, [...FINAL_CASE_STATES]),
          isNotNull(cases.dataRetainedUntil),
          lt(cases.dataRetainedUntil, now),
        ),
      ),
  );

  let removed = 0;
  let failed = 0;
  for (const { id } of due) {
    try {
      const files = await withTenant(runtime.db, tenantId, (tx) => caseFiles(tx, tenantId, [id]));
      for (const key of files) await storage.deleteObject(key);
      const done = await withTenant(runtime.db, tenantId, async (tx) => {
        const [row] = await tx
          .select({
            state: cases.state,
            subjectId: cases.subjectId,
            until: cases.dataRetainedUntil,
            policy: cases.policySnapshot,
          })
          .from(cases)
          .where(and(eq(cases.id, id), eq(cases.tenantId, tenantId)))
          .for('update', { skipLocked: true });
        if (!row?.until || row.until >= now || !FINAL_CASE_STATES.has(row.state)) return false;
        await removeCaseData(tx, tenantId, [id], now);
        const subjectRemoved = !(await subjectStillNeeded(tx, tenantId, row.subjectId));
        if (subjectRemoved) await removeSubjectData(tx, runtime, tenantId, row.subjectId, now);
        await appendAuditEvent(tx, {
          tenantId,
          caseId: id,
          action: 'retention.case_data_removed',
          actorKind: 'scheduler',
          reason: `Policy ${row.policy.slug} v${row.policy.version} keeps a case's personal data ${row.policy.retention.extractedDataDays} days after it closes.`,
          metadata: { fileCount: files.length, subjectRemoved },
        });
        return true;
      });
      if (done) removed++;
    } catch (error) {
      failed++;
      console.error(
        JSON.stringify({
          event: 'retention.case_data_failed',
          tenantId,
          caseId: id,
          error: error instanceof Error ? error.message : 'unknown',
        }),
      );
    }
  }
  if (failed > 0) throw new Error(`Retention left ${plural(failed, 'case', 'cases')} for the next run.`);
  return { removed, failed };
}
