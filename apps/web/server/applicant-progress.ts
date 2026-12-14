import { and, asc, eq } from 'drizzle-orm';
import { LIVENESS_LIMITS, livenessStateAt, livenessStepSettled, type LivenessState } from '@openkyc/core';
import { evidence, livenessSessions, questionnaireResponses, type TenantTx } from '@openkyc/db';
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

export async function applicantProgress(tx: TenantTx, found: ApplicantCase): Promise<ApplicantProgress> {
  const scope = (table: typeof evidence | typeof livenessSessions | typeof questionnaireResponses) =>
    and(eq(table.caseId, found.id), eq(table.tenantId, found.tenantId));
  // One transaction is one connection, which runs one query at a time: ask in turn.
  const rows = await tx.select({ metadata: evidence.metadata }).from(evidence).where(scope(evidence));
  const sessions = await tx
    .select({ state: livenessSessions.state, progress: livenessSessions.progress })
    .from(livenessSessions)
    .where(scope(livenessSessions))
    .orderBy(asc(livenessSessions.createdAt));
  const [answers] = await tx
    .select({ id: questionnaireResponses.id })
    .from(questionnaireResponses)
    .where(scope(questionnaireResponses))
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
    .filter((s) => s.enabled && s.interactive && s.required)
    .map((s) => s.kind);
  const active =
    found.requestedSteps.length > 0 ? steps.filter((k) => found.requestedSteps.includes(k)) : steps;
  const done: Record<string, boolean> = {
    id_document: progress.uploads.id_front > 0,
    liveness_selfie: progress.liveness.settled,
    proof_of_address: progress.uploads.proof_of_address > 0,
    corporate_documents: progress.uploads.corporate_document > 0,
    questionnaire: progress.questionnaire,
  };
  return active.filter((kind) => done[kind] === false);
}
