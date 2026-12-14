import { randomUUID } from 'node:crypto';
import type { CheckReasonCode, CheckResult } from '@openkyc/core';
import type { EvidenceLedger } from './ledger.ts';
import type { CaseInvestigationInput } from './types.ts';

/**
 * Liveness and face match, from what the server measured. Passes only when the liveness
 * challenge passed, the selfie clearly matches the document portrait, and the policy trusts the
 * liveness method used. Everything else goes to a person; a clear mismatch is marked failed.
 */
export function livenessFaceCheck(input: CaseInvestigationInput, ledger: EvidenceLedger): CheckResult | null {
  const selfieSubmitted = input.documents.some((d) => d.kind === 'selfie');
  const face = input.faceVerification;
  if (!face && !selfieSubmitted) return null;

  const id = `chk_face_${randomUUID().slice(0, 8)}`;
  if (!face) {
    return {
      id,
      kind: 'liveness_face',
      label: 'Liveness & face match',
      status: 'review',
      detail: 'The selfie was not verified on the server. A person must compare it with the document.',
      evidenceIds: [],
      riskPoints: 15,
      warnings: ['Liveness and face match did not run.'],
      reasonCodes: ['SELFIE_NOT_VERIFIED'],
      data: { notRun: 'not_verified' },
    };
  }

  const ev = ledger.addEvidence({
    kind: 'selfie',
    title: 'Selfie and liveness challenge',
    source: `OpenKYC server · ${face.liveness.method}`,
    metadata: { liveness: face.liveness, match: face.match, capturedEvidenceIds: face.evidenceIds },
  });
  const { similarity, threshold, reviewBelow } = face.match;
  const trusted =
    input.policy.autoApprove.trustBuiltInLiveness || !face.liveness.method.startsWith('builtin');
  const livenessPassed = face.liveness.status === 'passed';
  // Every finding, whichever one sets the detail below.
  const reasonCodes: CheckReasonCode[] = [];
  if (!livenessPassed) {
    reasonCodes.push(face.liveness.status === 'failed' ? 'LIVENESS_FAILED' : 'LIVENESS_NOT_RUN');
  }
  if (similarity === null) reasonCodes.push('FACE_NOT_COMPARED');
  else if (similarity < threshold) reasonCodes.push('FACE_MISMATCH');
  else if (similarity < reviewBelow) reasonCodes.push('FACE_MATCH_UNCERTAIN');
  if (similarity !== null && !face.match.portraitOnMrzImage) {
    reasonCodes.push('PORTRAIT_NOT_ON_VERIFIED_PHOTO');
  }
  if (livenessPassed && !trusted) reasonCodes.push('LIVENESS_METHOD_NOT_ACCEPTED');

  const outcome = ((): Pick<CheckResult, 'status' | 'detail' | 'warnings' | 'riskPoints'> => {
    if (!livenessPassed) {
      return {
        status: 'review',
        detail: `Liveness ${face.liveness.status === 'failed' ? 'failed' : 'did not run'}: ${face.liveness.detail}`,
        warnings: ['A person must confirm a live person took the selfie.'],
        riskPoints: 18,
      };
    }
    if (similarity === null) {
      return {
        status: 'review',
        detail: `The selfie was not compared with the document: ${face.match.detail}`,
        warnings: ['Face match did not run.'],
        riskPoints: 15,
      };
    }
    const pct = `${Math.round(similarity * 100)}%`;
    if (similarity < threshold) {
      return {
        status: 'failed',
        detail: `The selfie does not match the document portrait (similarity ${pct}).`,
        warnings: ['The person in the selfie appears to be someone other than the document holder.'],
        riskPoints: 35,
      };
    }
    if (similarity < reviewBelow) {
      return {
        status: 'review',
        detail: `The selfie may match the document portrait (similarity ${pct}). A person should compare them.`,
        warnings: ['Borderline face match.'],
        riskPoints: 12,
      };
    }
    if (!face.match.portraitOnMrzImage) {
      return {
        status: 'review',
        detail: `The selfie matches the portrait (similarity ${pct}), but the portrait and the document's machine-readable data are on different photos. A person must confirm they are the same document.`,
        warnings: ['Portrait not on the verified photo.'],
        riskPoints: 8,
      };
    }
    if (!trusted) {
      return {
        status: 'review',
        detail: `Liveness challenge passed and the face matches (similarity ${pct}). Policy asks a person to confirm built-in liveness.`,
        warnings: [],
        riskPoints: 0,
      };
    }
    return {
      status: 'passed',
      detail: `Liveness challenge passed · face matches the document (similarity ${pct})`,
      warnings: [],
      riskPoints: 0,
    };
  })();

  return {
    id,
    kind: 'liveness_face',
    label: 'Liveness & face match',
    ...outcome,
    reasonCodes,
    evidenceIds: [ev.id, ...face.evidenceIds],
    data: { liveness: face.liveness, match: face.match, policyTrustsLiveness: trusted },
  };
}
