import { randomUUID } from 'node:crypto';
import type { CheckResult } from '@openkyc/core';
import type { EvidenceLedger } from './ledger.ts';
import type { CaseInvestigationInput } from './types.ts';

/**
 * Proof of address. OpenKYC does not yet read names, addresses or dates from these documents on
 * the server, so every one goes to a person with what to look for.
 */
export function proofOfAddressCheck(
  input: CaseInvestigationInput,
  ledger: EvidenceLedger,
): CheckResult | null {
  const poa = input.documents.find((d) => d.kind === 'proof_of_address');
  if (!poa) return null;
  const maxAge = input.policy.proofOfAddressMaxAgeDays;
  const problems = poa.reading?.qualityProblems ?? [];
  const ev = ledger.addEvidence({
    kind: 'proof_of_address',
    title: poa.filename,
    source: 'Applicant upload',
    metadata: { qualityProblems: problems },
  });
  return {
    id: `chk_poa_${randomUUID().slice(0, 8)}`,
    kind: 'proof_of_address',
    label: 'Proof of address',
    status: 'review',
    detail: `A person must confirm the name and address match the application and the document is under ${maxAge} days old.`,
    evidenceIds: [ev.id, poa.id],
    riskPoints: 0,
    warnings: problems.length > 0 ? [`Photo quality: ${problems.join(', ')}.`] : [],
    reasonCodes:
      problems.length > 0
        ? ['PROOF_OF_ADDRESS_NOT_READ', 'DOCUMENT_PHOTO_QUALITY_POOR']
        : ['PROOF_OF_ADDRESS_NOT_READ'],
    data: { notRead: 'not_supported', maxAgeDays: maxAge, qualityProblems: problems },
  };
}
