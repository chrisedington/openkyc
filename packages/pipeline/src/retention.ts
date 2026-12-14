import { and, eq, isNotNull, lt } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import { appendAuditEvent, evidence, withTenant, type DbRuntime } from '@openkyc/db';

/**
 * Deletes evidence past its retention date: the stored file first, then the encrypted payload
 * and metadata. The evidence row stays so citations and the audit trail still resolve.
 * Returns how many items were purged.
 */
export async function purgeExpiredEvidence(
  runtime: DbRuntime,
  storage: StorageAdapter,
  tenantId: string,
  now: Date = new Date(),
): Promise<number> {
  return withTenant(runtime.db, tenantId, async (tx) => {
    const expired = await tx
      .select({ id: evidence.id, storageKey: evidence.storageKey })
      .from(evidence)
      .where(and(eq(evidence.tenantId, tenantId), isNotNull(evidence.expiresAt), lt(evidence.expiresAt, now)))
      .for('update');
    if (expired.length === 0) return 0;

    for (const item of expired) {
      if (item.storageKey) await storage.deleteObject(item.storageKey);
      await tx
        .update(evidence)
        .set({
          encryptedPayload: null,
          storageKey: null,
          sha256: null,
          expiresAt: null,
          metadata: { purged: true, purgedAt: now.toISOString() },
        })
        .where(and(eq(evidence.id, item.id), eq(evidence.tenantId, tenantId)));
    }

    await appendAuditEvent(tx, {
      tenantId,
      action: 'retention.purge_completed',
      actorKind: 'scheduler',
      reason: `Purged ${expired.length} expired evidence item(s) under the tenant's retention policy.`,
      metadata: { count: expired.length },
    });
    return expired.length;
  });
}
