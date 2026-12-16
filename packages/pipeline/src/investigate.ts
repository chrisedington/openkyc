import { and, eq } from 'drizzle-orm';
import type { StorageAdapter } from '@openkyc/adapters';
import { runCaseInvestigation } from '@openkyc/agents';
import { applyCaseTransition, cases, withTenant, type DbRuntime } from '@openkyc/db';
import { buildTenantAdapters, type PipelineOptions } from './adapters.ts';
import { readAddressProof } from './address-proof.ts';
import { verifyFaces } from './face-verification.ts';
import { loadInvestigationInput } from './load-input.ts';
import { persistInvestigation } from './persist.ts';

/** What an investigation needs from the process running it. */
export interface PipelineDeps {
  runtime: DbRuntime;
  pipeline: PipelineOptions;
  storage: StorageAdapter;
}

export type InvestigationOutcome =
  | { status: 'completed'; state: string; riskLevel: string }
  | { status: 'skipped'; reason: 'not_investigating' };

/**
 * Investigates a submitted case and moves it on through the state machine. Provider calls run
 * outside any database transaction; the results are written in one transaction that first locks
 * the case and confirms it is still waiting, so a case withdrawn or finished meanwhile is left alone.
 */
export async function investigateCase(
  deps: PipelineDeps,
  tenantId: string,
  caseId: string,
): Promise<InvestigationOutcome> {
  const { runtime, pipeline: options, storage } = deps;
  const prepared = await withTenant(runtime.db, tenantId, async (tx) => {
    const loaded = await loadInvestigationInput(runtime, tx, tenantId, caseId);
    if (!loaded) return null;
    const adapters = await buildTenantAdapters(runtime, tx, tenantId, options);
    return { loaded, adapters };
  });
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
    { ...loaded.input, faceVerification, addressProof },
    prepared.adapters,
  );

  return withTenant(runtime.db, tenantId, async (tx) => {
    const [locked] = await tx
      .select({ state: cases.state })
      .from(cases)
      .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)))
      .for('update');
    if (locked?.state !== 'investigating') return { status: 'skipped', reason: 'not_investigating' } as const;

    await persistInvestigation(
      tx,
      { tenantId, caseId, evidenceCount: prepared.loaded.evidenceCount, tags: prepared.loaded.tags },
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
        possibleMatchCount: output.screeningMatches.length,
        confirmedSanctionsCount: 0,
        reviewReasons: output.reviewReasons,
      },
      { kind: 'worker' },
    );
    // Throwing rolls back the findings too, so the job fails visibly and is retried rather than
    // leaving the case in `investigating` with results nobody can act on.
    if (!moved.ok) throw new Error(`Investigation finished but the case could not move on: ${moved.code}`);
    return { status: 'completed', state: moved.state, riskLevel: output.riskLevel } as const;
  });
}
