import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { FINAL_CASE_STATES } from '@openkyc/core';
import {
  agentTraces,
  appendAuditEvent,
  cases,
  checks,
  deviceIpReports,
  evidence,
  getOrCreateTenantDek,
  livenessSessions,
  ownershipNodes,
  questionnaireResponses,
  recommendations,
  screeningMatches,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import type { StorageAdapter } from '@openkyc/adapters';

export type ErasureOutcome =
  | { ok: true; caseCount: number; fileCount: number }
  | { ok: false; code: 'not_found' | 'case_open'; message: string };

const ERASED = '[Erased]';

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
      .select({ id: cases.id, state: cases.state })
      .from(cases)
      .where(and(eq(cases.subjectId, subjectId), eq(cases.tenantId, tenantId)));
    const caseIds = subjectCases.map((c) => c.id);
    const files =
      caseIds.length === 0
        ? []
        : await tx
            .select({ storageKey: evidence.storageKey })
            .from(evidence)
            .where(
              and(
                eq(evidence.tenantId, tenantId),
                inArray(evidence.caseId, caseIds),
                isNotNull(evidence.storageKey),
              ),
            );
    return { subjectCases, files: files.flatMap((f) => (f.storageKey ? [f.storageKey] : [])) };
  });
  if (!found) return { ok: false, code: 'not_found', message: 'No such person or business.' };

  const open = found.subjectCases.filter((c) => !FINAL_CASE_STATES.has(c.state));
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
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    await tx
      .update(subjects)
      .set({
        displayName: '[Erased Subject]',
        jurisdiction: null,
        registrationNumber: null,
        lei: null,
        erasedAt: new Date(),
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {
          erased: true,
          erasedAt: new Date().toISOString(),
        }),
        updatedAt: new Date(),
      })
      .where(and(eq(subjects.id, subjectId), eq(subjects.tenantId, tenantId)));

    if (caseIds.length > 0) {
      const ofCases = (table: { tenantId: AnyPgColumn; caseId: AnyPgColumn }) =>
        and(eq(table.tenantId, tenantId), inArray(table.caseId, caseIds));
      await tx
        .update(evidence)
        .set({
          title: ERASED,
          storageKey: null,
          sha256: null,
          encryptedPayload: null,
          metadata: {},
        })
        .where(ofCases(evidence));
      await tx
        .update(checks)
        .set({ detail: ERASED, warnings: [], encryptedData: null })
        .where(ofCases(checks));
      // A rule's reason says what the person answered, such as a declared public role.
      await tx
        .update(cases)
        .set({ secondApprovalReasons: [] })
        .where(and(eq(cases.tenantId, tenantId), inArray(cases.id, caseIds)));
      await tx
        .update(screeningMatches)
        .set({ subjectName: ERASED, subjectBirthYear: null, subjectNationality: null })
        .where(ofCases(screeningMatches));
      // A match the reviewer did not confirm is someone else, whose name only resembles this
      // person's. A confirmed match is the record of the screening decision, and stays.
      await tx
        .update(screeningMatches)
        .set({ matchedName: ERASED, matchedBirthYear: null, matchedNationality: null, details: {} })
        .where(and(ofCases(screeningMatches), ne(screeningMatches.status, 'confirmed_match')));
      await tx.delete(ownershipNodes).where(ofCases(ownershipNodes));
      await tx.delete(questionnaireResponses).where(ofCases(questionnaireResponses));
      await tx.delete(deviceIpReports).where(ofCases(deviceIpReports));
      await tx.delete(livenessSessions).where(ofCases(livenessSessions));
      await tx.delete(agentTraces).where(ofCases(agentTraces));
      await tx.delete(recommendations).where(ofCases(recommendations));
    }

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
