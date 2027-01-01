import { and, eq } from 'drizzle-orm';
import { FINAL_CASE_STATES } from '@openkyc/core';
import { appendAuditEvent, cases, subjects, withTenant, type DbRuntime } from '@openkyc/db';
import type { StorageAdapter } from '@openkyc/adapters';
import { caseFiles, removeCaseData, removeSubjectData } from '@openkyc/pipeline';

export type ErasureOutcome =
  | { ok: true; caseCount: number; fileCount: number }
  | { ok: false; code: 'not_found' | 'case_open'; message: string };

/**
 * Removes what describes a person from every case about them, and keeps the record of what was
 * decided: each case's state, its decisions and notes, its audit log, and each check's kind, status
 * and reason codes. Files go first; a retry after a failure finds them gone and carries on.
 */
export async function eraseSubject(
  runtime: DbRuntime,
  storage: StorageAdapter,
  tenantId: string,
  subjectId: string,
  actor: { userId: string; reason: string },
): Promise<ErasureOutcome> {
  const found = await withTenant(runtime.db, tenantId, async (tx) => {
    const [subject] = await tx
      .select({ id: subjects.id })
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.tenantId, tenantId)))
      .limit(1);
    if (!subject) return null;
    const subjectCases = await tx
      .select({ id: cases.id, state: cases.state, externalSource: cases.externalSource })
      .from(cases)
      .where(and(eq(cases.subjectId, subjectId), eq(cases.tenantId, tenantId)));
    const files = await caseFiles(
      tx,
      tenantId,
      subjectCases.map((c) => c.id),
    );
    return { subjectCases, files };
  });
  if (!found) return { ok: false, code: 'not_found', message: 'No such person or business.' };

  const open = found.subjectCases.filter((c) => c.externalSource === null && !FINAL_CASE_STATES.has(c.state));
  if (open.length > 0) {
    return {
      ok: false,
      code: 'case_open',
      message: `${open.length} case${open.length === 1 ? ' is' : 's are'} still open. Withdraw or decide ${open.length === 1 ? 'it' : 'them'} first.`,
    };
  }

  for (const key of found.files) await storage.deleteObject(key);

  const caseIds = found.subjectCases.map((c) => c.id);
  await withTenant(runtime.db, tenantId, async (tx) => {
    const now = new Date();
    await removeSubjectData(tx, runtime, tenantId, subjectId, now);
    await removeCaseData(tx, tenantId, caseIds, now);
    await appendAuditEvent(tx, {
      tenantId,
      action: 'subject.erased',
      actorKind: 'operator',
      actorUserId: actor.userId,
      reason: actor.reason,
      metadata: { subjectId, caseCount: caseIds.length, fileCount: found.files.length },
    });
  });

  return { ok: true, caseCount: caseIds.length, fileCount: found.files.length };
}
