import { and, asc, eq, sql, type AnyColumn } from 'drizzle-orm';
import { LIVENESS_LIMITS, livenessStateAt, livenessStepSettled, type LivenessState } from '@openkyc/core';
import { cases, evidence, livenessSessions, questionnaireResponses, type TenantTx } from '@openkyc/db';
import { isUploadSlot } from '@openkyc/pipeline';
import type { ApplicantCase } from './applicant-case.ts';

export interface ApplicantProgress {
  /** How many uploads each slot has; the newest one counts. */
  uploads: { id_front: number; id_back: number; proof_of_address: number; corporate_document: number };
  liveness: {
    /** The newest challenge's state, with an abandoned one counted as expired. */
    state: LivenessState | null;
    attemptsLeft: number;
    /** Whether the applicant may move on from the selfie step (see `livenessStepSettled`). */
    settled: boolean;
  };
  questionnaire: boolean;
}

export const REQUESTABLE_STEP_KINDS = [
  'id_document',
  'liveness_selfie',
  'proof_of_address',
  'corporate_documents',
  'questionnaire',
] as const;

export const DOCUMENT_SLOT_BY_STEP = {
  id_document: 'id_front',
  proof_of_address: 'proof_of_address',
  corporate_documents: 'corporate_document',
} as const;

/** Evidence requested by a reviewer must have been sent after that request. */
export function afterInformationRequest(found: ApplicantCase, createdAt: AnyColumn) {
  if (found.rfiMessage === null) return undefined;
  return sql`${createdAt} > (select ${cases.updatedAt} from ${cases} where ${cases.id} = ${found.id} and ${cases.tenantId} = ${found.tenantId})`;
}

export async function applicantProgress(tx: TenantTx, found: ApplicantCase): Promise<ApplicantProgress> {
  const scope = (table: typeof evidence | typeof livenessSessions | typeof questionnaireResponses) =>
    and(eq(table.caseId, found.id), eq(table.tenantId, found.tenantId));
  // One transaction is one connection, which runs one query at a time: ask in turn.
  const rows = await tx
    .select({ metadata: evidence.metadata })
    .from(evidence)
    .where(and(scope(evidence), afterInformationRequest(found, evidence.createdAt)));
  const sessions = await tx
    .select({ state: livenessSessions.state, progress: livenessSessions.progress })
    .from(livenessSessions)
    .where(and(scope(livenessSessions), afterInformationRequest(found, livenessSessions.createdAt)))
    .orderBy(asc(livenessSessions.createdAt));
  const [answers] = await tx
    .select({ id: questionnaireResponses.id })
    .from(questionnaireResponses)
    .where(
      and(scope(questionnaireResponses), afterInformationRequest(found, questionnaireResponses.submittedAt)),
    )
    .limit(1);
  const uploads = { id_front: 0, id_back: 0, proof_of_address: 0, corporate_document: 0 };
  for (const row of rows) {
    const slot = row.metadata['slot'];
    if (isUploadSlot(slot)) uploads[slot] += 1;
  }
  const now = Date.now();
  const attempts = sessions.map((row) => ({ state: row.state, expiresAt: row.progress.expiresAt }));
  const last = attempts.at(-1);
  return {
    uploads,
    liveness: {
      state: last ? livenessStateAt(last, now) : null,
      attemptsLeft: Math.max(0, LIVENESS_LIMITS.maxAttempts - attempts.length),
      settled: livenessStepSettled(attempts, now),
    },
    questionnaire: Boolean(answers),
  };
}

/**
 * The workflow steps the applicant still has to complete before submitting. The selfie step counts
 * once it is settled, passed or not: anything but a pass goes to a person, and never traps the
 * applicant.
 */
export function missingSteps(found: ApplicantCase, progress: ApplicantProgress): string[] {
  const steps = found.workflowSnapshot.steps
    .filter(
      (s) =>
        s.enabled &&
        s.interactive &&
        (found.requestedSteps.length > 0 ? found.requestedSteps.includes(s.kind) : s.required),
    )
    .map((s) => s.kind);
  const done: Record<string, boolean> = {
    id_document: progress.uploads[DOCUMENT_SLOT_BY_STEP.id_document] > 0,
    liveness_selfie: progress.liveness.settled,
    proof_of_address: progress.uploads[DOCUMENT_SLOT_BY_STEP.proof_of_address] > 0,
    corporate_documents: progress.uploads[DOCUMENT_SLOT_BY_STEP.corporate_documents] > 0,
    questionnaire: progress.questionnaire,
  };
  return steps.filter((kind) => done[kind] === false);
}
