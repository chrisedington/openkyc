import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import { runCaseInvestigation } from '@openkyc/agents';
import {
  applyCaseTransition,
  cases,
  claimNextJob,
  failJob,
  investigationSuperseded,
  runClaimedJob,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { buildTenantAdapters, type PipelineOptions } from './adapters.ts';
import { readAddressProof } from './address-proof.ts';
import { verifyFaces } from './face-verification.ts';
import { loadInvestigationInput } from './load-input.ts';
import { persistInvestigation } from './persist.ts';
import { rereadIdentityPhotos } from './reread-documents.ts';

/** What an investigation needs from the process running it. */
export interface PipelineDeps {
  runtime: DbRuntime;
  pipeline: PipelineOptions;
  storage: StorageAdapter;
}

export type InvestigationOutcome =
  | { status: 'completed'; state: string; riskLevel: string }
  | { status: 'skipped'; reason: 'not_investigating' | 'superseded' };

/** What started a run and the job running it. */
export interface RunRequest {
  rerun?: boolean;
  jobId?: string;
}

/** A separate worker may already have claimed this request's job. Only the winner calls providers. */
export async function runInlineInvestigation(
  deps: PipelineDeps,
  tenantId: string,
  caseId: string,
  jobId: string,
): Promise<void> {
  const { db } = deps.runtime;
  const job = await claimNextJob(db, `inline_${randomUUID()}`, { id: jobId, tenantId, caseId });
  if (!job) return;
  try {
    await runClaimedJob(db, job, () =>
      runInvestigation(deps, tenantId, caseId, {
        jobId: job.id,
        rerun: job.payload['rerun'] === true,
      }),
    );
  } catch (error) {
    await failJob(db, job, 'Inline investigation failed.');
    throw error;
  }
}

/**
 * An investigation as its job asks for it, in the worker or inline. A run of the checks again
 * reads the identity photos afresh first, and returns the case to a person (decision 0041).
 */
export async function runInvestigation(
  deps: PipelineDeps,
  tenantId: string,
  caseId: string,
  options: RunRequest = {},
): Promise<InvestigationOutcome & { photosReread?: number }> {
  const reread = options.rerun
    ? await rereadIdentityPhotos(deps, tenantId, caseId, undefined, options.jobId)
    : undefined;
  const outcome = await investigateCase(deps, tenantId, caseId, options);
  return reread ? { ...outcome, photosReread: reread.reread } : outcome;
}

/**
 * Investigates a submitted case and moves it on through the state machine. Provider calls run
 * outside any database transaction; the results are written in one transaction that first locks
 * the case and confirms it is still waiting, so a case withdrawn or finished meanwhile is left alone.
 */
export async function investigateCase(
  deps: PipelineDeps,
  tenantId: string,
  caseId: string,
  run: RunRequest = {},
): Promise<InvestigationOutcome> {
  const { runtime, pipeline: options, storage } = deps;
  const prepared = await withTenant(runtime.db, tenantId, async (tx) => {
    // Check before paying for lookups and again under the case lock before saving.
    if (run.jobId && (await investigationSuperseded(tx, tenantId, caseId, run.jobId)))
      return 'superseded' as const;
    const loaded = await loadInvestigationInput(runtime, tx, tenantId, caseId);
    if (!loaded) return null;
    const adapters = await buildTenantAdapters(runtime, tx, tenantId, options);
    return { loaded, adapters };
  });
  if (prepared === 'superseded') return { status: 'skipped', reason: 'superseded' };
  if (!prepared) return { status: 'skipped', reason: 'not_investigating' };

  const { loaded } = prepared;
  const faceVerification = loaded.faceInputs
    ? await verifyFaces(runtime, storage, loaded.dek, tenantId, loaded.faceInputs)
    : undefined;
  const addressProof = loaded.addressProofFile
    ? await readAddressProof(runtime, storage, loaded.dek, tenantId, loaded.addressProofFile, {
        person: loaded.input.person,
        maxAgeDays: loaded.input.policy.proofOfAddressMaxAgeDays,
      })
    : undefined;
  const output = await runCaseInvestigation(
    { ...loaded.input, faceVerification, addressProof, ...(run.jobId ? { runId: run.jobId } : {}) },
    prepared.adapters,
  );

  return withTenant(runtime.db, tenantId, async (tx) => {
    const [locked] = await tx
      .select({ state: cases.state })
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
      .for('update');
    if (locked?.state !== 'investigating') return { status: 'skipped', reason: 'not_investigating' } as const;
    if (run.jobId && (await investigationSuperseded(tx, tenantId, caseId, run.jobId))) {
      return { status: 'skipped', reason: 'superseded' } as const;
    }

    const matches = await persistInvestigation(
      tx,
      { tenantId, caseId, tags: prepared.loaded.tags },
      output,
      (value) => runtime.crypto.encryptJson(loaded.dek, tenantId, value),
    );
    const moved = await applyCaseTransition(
      tx,
      tenantId,
      caseId,
      {
        type: 'investigation_completed',
        allChecksPassed: output.allChecksPassed,
        riskLevel: output.riskLevel,
        // Every match still open, this run's and any a person escalated, and every one confirmed: a
        // case run again after a reviewer confirmed a match is never approved on its own.
        possibleMatchCount: matches.open,
        confirmedSanctionsCount: matches.confirmed,
        reviewReasons: output.reviewReasons,
        ...(run.rerun ? { rerun: true } : {}),
      },
      { kind: 'worker' },
    );
    // Throwing rolls back the findings too, so the job fails visibly and is retried rather than
    // leaving the case in `investigating` with results nobody can act on.
    if (!moved.ok) throw new Error(`Investigation finished but the case could not move on: ${moved.code}`);
    return { status: 'completed', state: moved.state, riskLevel: output.riskLevel } as const;
  });
}
