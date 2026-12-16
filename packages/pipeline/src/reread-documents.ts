import { and, asc, eq } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import {
  appendAuditEvent,
  cases,
  evidence,
  getOrCreateTenantDek,
  investigationSuperseded,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { NormalisedImage } from '@openkyc/vision';
import { readIdentityDocument } from './read-document.ts';

type ReadPhoto = typeof readIdentityDocument;

const PHOTO_SIDES = { id_front: 'front', id_back: 'back' } as const;

/**
 * Reads a case's identity photos again with the current reader, before the checks run again
 * (decision 0041). The newest photo for each side counts, as in the investigation. The photos are
 * read outside any transaction; the readings are written in one short transaction that first
 * confirms the case is still being investigated, and each one replaced is recorded. A photo whose
 * file is gone, or a reading that could not be made because the models are missing, leaves the
 * stored reading as it was.
 */
export async function rereadIdentityPhotos(
  deps: { runtime: DbRuntime; storage: StorageAdapter },
  tenantId: string,
  caseId: string,
  read: ReadPhoto = readIdentityDocument,
  /** The job running this, when a worker does: a run a newer request superseded writes nothing. */
  jobId?: string,
): Promise<{ reread: number }> {
  const { runtime, storage } = deps;
  const loaded = await withTenant(runtime.db, tenantId, async (tx) => {
    const [caseRow] = await tx
      .select({ state: cases.state })
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));
    if (caseRow?.state !== 'investigating') return null;
    const rows = await tx
      .select({
        id: evidence.id,
        metadata: evidence.metadata,
        storageKey: evidence.storageKey,
        encryptedPayload: evidence.encryptedPayload,
      })
      .from(evidence)
      .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)))
      .orderBy(asc(evidence.createdAt), asc(evidence.citationNumber));
    const newest = new Map<keyof typeof PHOTO_SIDES, (typeof rows)[number]>();
    for (const row of rows) {
      const slot = row.metadata['slot'];
      if (slot === 'id_front' || slot === 'id_back') newest.set(slot, row);
    }
    return { dek: await getOrCreateTenantDek(tx, runtime.crypto, tenantId), newest };
  });
  if (!loaded) return { reread: 0 };

  const readings: { id: string; storageKey: string; payload: Record<string, unknown> }[] = [];
  for (const [slot, row] of loaded.newest) {
    if (!row.storageKey) continue;
    let bytes: Buffer;
    try {
      bytes = runtime.crypto.decryptBytes(loaded.dek, tenantId, await storage.getObject(row.storageKey));
    } catch {
      continue;
    }
    // Stored as the upload route normalised it, so the reader sees the image it saw then. A photo
    // the reader cannot read now keeps what it read before, rather than failing the run.
    let reading: Awaited<ReturnType<ReadPhoto>>;
    try {
      reading = await read(bytes as NormalisedImage, PHOTO_SIDES[slot]);
    } catch {
      continue;
    }
    if (reading.notRead) continue;
    const sealed = row.encryptedPayload
      ? runtime.crypto.decryptJson<Record<string, unknown>>(loaded.dek, tenantId, row.encryptedPayload)
      : {};
    readings.push({ id: row.id, storageKey: row.storageKey, payload: { ...sealed, reading } });
  }
  if (readings.length === 0) return { reread: 0 };

  return withTenant(runtime.db, tenantId, async (tx) => {
    const [locked] = await tx
      .select({ state: cases.state })
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
      .for('update');
    if (locked?.state !== 'investigating') return { reread: 0 };
    if (jobId && (await investigationSuperseded(tx, tenantId, caseId, jobId))) return { reread: 0 };
    // Only while the file is still there: retention or an erasure may have removed it, and its
    // details with it, since it was read.
    const written: string[] = [];
    for (const { id, storageKey, payload } of readings) {
      const updated = await tx
        .update(evidence)
        .set({ encryptedPayload: runtime.crypto.encryptJson(loaded.dek, tenantId, payload) })
        .where(
          and(
            eq(evidence.id, id),
            eq(evidence.caseId, caseId),
            eq(evidence.tenantId, tenantId),
            eq(evidence.storageKey, storageKey),
          ),
        )
        .returning({ id: evidence.id });
      if (updated.length > 0) written.push(id);
    }
    if (written.length === 0) return { reread: 0 };
    await appendAuditEvent(tx, {
      tenantId,
      caseId,
      action: 'case.documents_reread',
      actorKind: 'worker',
      metadata: { evidenceIds: written },
    });
    return { reread: written.length };
  });
}
