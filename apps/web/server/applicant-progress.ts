import { and, desc, eq } from 'drizzle-orm';
import type { LivenessState } from '@openkyc/core';
import { evidence, livenessSessions, questionnaireResponses, type TenantTx } from '@openkyc/db';
import type { ApplicantCase } from './applicant-case.ts';

export interface ApplicantProgress {
  /** How many uploads each slot has; the newest one counts. */
  uploads: { id_front: number; id_back: number; proof_of_address: number; corporate_document: number };
  liveness: LivenessState | null;
  questionnaire: boolean;
}

const UPLOAD_SLOTS = ['id_front', 'id_back', 'proof_of_address', 'corporate_document'] as const;
const isSlot = (v: unknown): v is (typeof UPLOAD_SLOTS)[number] =>
  typeof v === 'string' && (UPLOAD_SLOTS as readonly string[]).includes(v);

export async function applicantProgress(tx: TenantTx, found: ApplicantCase): Promise<ApplicantProgress> {
  const scope = (table: typeof evidence | typeof livenessSessions | typeof questionnaireResponses) =>
    and(eq(table.caseId, found.id), eq(table.tenantId, found.tenantId));
  const [rows, [session], [answers]] = await Promise.all([
    tx.select({ metadata: evidence.metadata }).from(evidence).where(scope(evidence)),
    tx
      .select({ state: livenessSessions.state })
      .from(livenessSessions)
      .where(scope(livenessSessions))
      .orderBy(desc(livenessSessions.createdAt))
      .limit(1),
    tx
      .select({ id: questionnaireResponses.id })
      .from(questionnaireResponses)
      .where(scope(questionnaireResponses))
      .limit(1),
  ]);
  const uploads = { id_front: 0, id_back: 0, proof_of_address: 0, corporate_document: 0 };
  for (const row of rows) {
    const slot = row.metadata['slot'];
    if (isSlot(slot)) uploads[slot] += 1;
  }
  return { uploads, liveness: session?.state ?? null, questionnaire: Boolean(answers) };
}

/**
 * The workflow steps the applicant still has to complete before submitting. A finished liveness
 * challenge counts whether it passed or failed: a failure goes to a person, it does not trap the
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
    liveness_selfie: progress.liveness === 'passed' || progress.liveness === 'failed',
    proof_of_address: progress.uploads.proof_of_address > 0,
    corporate_documents: progress.uploads.corporate_document > 0,
    questionnaire: progress.questionnaire,
  };
  return active.filter((kind) => done[kind] === false);
}
