import { and, eq, inArray, isNotNull, ne, notInArray, or, isNull } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { FINAL_CASE_STATES } from '@openkyc/core';
import {
  agentTraces,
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
  type DbRuntime,
  type TenantTx,
} from '@openkyc/db';

const REMOVED = '[Erased]';
const FINAL = [...FINAL_CASE_STATES];

/** The stored files of these cases, which go before their rows so a retry finds them gone. */
export async function caseFiles(
  tx: TenantTx,
  tenantId: string,
  caseIds: readonly string[],
): Promise<string[]> {
  if (caseIds.length === 0) return [];
  const rows = await tx
    .select({ storageKey: evidence.storageKey })
    .from(evidence)
    .where(
      and(
        eq(evidence.tenantId, tenantId),
        inArray(evidence.caseId, [...caseIds]),
        isNotNull(evidence.storageKey),
      ),
    );
  return rows.flatMap((r) => (r.storageKey ? [r.storageKey] : []));
}

/**
 * Removes what describes a person from closed cases, and keeps the record of what was decided:
 * each case's state, its decisions and notes, its audit log, and each check's kind, status and
 * reason codes. Delete the cases' files first (`caseFiles`).
 */
export async function removeCaseData(
  tx: TenantTx,
  tenantId: string,
  caseIds: readonly string[],
  now: Date,
): Promise<void> {
  if (caseIds.length === 0) return;
  const ids = [...caseIds];
  const ofCases = (table: { tenantId: AnyPgColumn; caseId: AnyPgColumn }) =>
    and(eq(table.tenantId, tenantId), inArray(table.caseId, ids));
  await tx
    .update(evidence)
    .set({
      title: REMOVED,
      storageKey: null,
      sha256: null,
      encryptedPayload: null,
      expiresAt: null,
      metadata: {},
    })
    .where(ofCases(evidence));
  await tx.update(checks).set({ detail: REMOVED, warnings: [], encryptedData: null }).where(ofCases(checks));
  // A rule's reason says what the person answered, such as a declared public role.
  await tx
    .update(cases)
    .set({ secondApprovalReasons: [], dataRetainedUntil: null, dataRemovedAt: now })
    .where(and(eq(cases.tenantId, tenantId), inArray(cases.id, ids)));
  await tx
    .update(screeningMatches)
    .set({ subjectName: REMOVED, subjectBirthYear: null, subjectNationality: null })
    .where(ofCases(screeningMatches));
  // A match the reviewer did not confirm is someone else, whose name only resembles this
  // person's. A confirmed match is the record of the screening decision, and stays.
  await tx
    .update(screeningMatches)
    .set({ matchedName: REMOVED, matchedBirthYear: null, matchedNationality: null, details: {} })
    .where(and(ofCases(screeningMatches), ne(screeningMatches.status, 'confirmed_match')));
  await tx.delete(ownershipNodes).where(ofCases(ownershipNodes));
  await tx.delete(questionnaireResponses).where(ofCases(questionnaireResponses));
  await tx.delete(deviceIpReports).where(ofCases(deviceIpReports));
  await tx.delete(livenessSessions).where(ofCases(livenessSessions));
  await tx.delete(agentTraces).where(ofCases(agentTraces));
  await tx.delete(recommendations).where(ofCases(recommendations));
}

/** Replaces a person's or business's own details with a marker that they were removed. */
export async function removeSubjectData(
  tx: TenantTx,
  runtime: DbRuntime,
  tenantId: string,
  subjectId: string,
  now: Date,
): Promise<void> {
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
  await tx
    .update(subjects)
    .set({
      displayName: '[Erased Subject]',
      jurisdiction: null,
      registrationNumber: null,
      lei: null,
      erasedAt: now,
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {
        erased: true,
        erasedAt: now.toISOString(),
      }),
      updatedAt: now,
    })
    .where(and(eq(subjects.id, subjectId), eq(subjects.tenantId, tenantId), isNull(subjects.erasedAt)));
}

/** Whether a person or business still has a case that is open or still holds their data. */
export async function subjectStillNeeded(
  tx: TenantTx,
  tenantId: string,
  subjectId: string,
): Promise<boolean> {
  const [held] = await tx
    .select({ id: cases.id })
    .from(cases)
    .where(
      and(
        eq(cases.tenantId, tenantId),
        eq(cases.subjectId, subjectId),
        or(notInArray(cases.state, FINAL), isNull(cases.dataRemovedAt)),
      ),
    )
    .limit(1);
  return Boolean(held);
}
