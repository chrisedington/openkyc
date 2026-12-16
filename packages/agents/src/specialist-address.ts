import { randomUUID } from 'node:crypto';
import type { AddressProofReading, CheckReasonCode, CheckResult } from '@openkyc/core';
import type { EvidenceLedger } from './ledger.ts';
import type { CaseInvestigationInput } from './types.ts';

type Judged = Extract<AddressProofReading, { status: 'judged' }>;
type NotRead = Extract<AddressProofReading, { status: 'not_read' }>;

const NOT_READ: Record<NotRead['why'], string> = {
  too_large: 'The PDF is larger than the server reads.',
  not_pdf: 'The file is not a PDF the server can read.',
  encrypted: 'The PDF is protected with a password.',
  unreadable: 'The PDF could not be read; it may be damaged.',
  no_text: 'The PDF holds images only, such as a scan, and no text.',
  timeout: 'The PDF took too long to read.',
  too_little_text: 'The PDF holds too little text to find a name, an address and a date in it.',
};

const days = (n: number) =>
  n === 0 ? 'the day it was sent' : `${n} day${n === 1 ? '' : 's'} before it was sent`;

/** What the document states and what it does not, in the reviewer's words, with codes for the gaps. */
function findings(reading: Judged, maxAge: number) {
  const stated: string[] = [];
  const missing: string[] = [];
  const codes: CheckReasonCode[] = [];
  if (reading.nameFound) stated.push("the applicant's name");
  else {
    missing.push(
      "The applicant's name is not on it in full. An initial alone could be anyone in the household.",
    );
    codes.push('PROOF_OF_ADDRESS_NAME_NOT_FOUND');
  }
  if (reading.address === 'found') stated.push('the address the business sent');
  else if (reading.address === 'not_found') {
    missing.push("The address the business sent is not next to the applicant's name.");
    codes.push('PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND');
  } else {
    missing.push('The business sent no address with the case, so the address was not compared.');
    codes.push('PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS');
  }
  const { date } = reading;
  if (date.status === 'recent' && date.ageDays !== null) stated.push(`a date ${days(date.ageDays)}`);
  else if (date.status === 'too_old' && date.ageDays !== null) {
    missing.push(`Its newest date is ${days(date.ageDays)}, past the policy's ${maxAge} days.`);
    codes.push('PROOF_OF_ADDRESS_TOO_OLD');
  } else {
    missing.push('No date up to the day it was sent is on it.');
    codes.push('PROOF_OF_ADDRESS_DATE_NOT_FOUND');
  }
  return { stated, missing, codes };
}

const listed = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * Proof of address. The worker reads a PDF's text and says whether it states the applicant's name,
 * the address the business sent next to it, and a recent date. That a document states them is not
 * proof it is genuine, so the finding says what it states, and anything missing goes to a person.
 * With nothing missing it passes only where the policy trusts a reading (`trustAddressProof`),
 * since a forged PDF can state the same details. A photo, or a PDF the worker could not read,
 * goes to a person with what to look for.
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
  const base = {
    id: `chk_poa_${randomUUID().slice(0, 8)}`,
    kind: 'proof_of_address' as const,
    label: 'Proof of address',
    evidenceIds: [ev.id, poa.id],
    riskPoints: 0,
  };
  const ask = `A person must confirm the name and address match the application and the document is under ${maxAge} days old.`;
  const reading = input.addressProof?.evidenceId === poa.id ? input.addressProof : undefined;

  if (!reading || reading.status === 'not_read') {
    return {
      ...base,
      status: 'review',
      detail: reading ? `${NOT_READ[reading.why]} ${ask}` : ask,
      warnings: problems.length > 0 ? [`Photo quality: ${problems.join(', ')}.`] : [],
      reasonCodes:
        problems.length > 0
          ? ['PROOF_OF_ADDRESS_NOT_READ', 'DOCUMENT_PHOTO_QUALITY_POOR']
          : ['PROOF_OF_ADDRESS_NOT_READ'],
      data: { notRead: reading?.why ?? 'not_supported', maxAgeDays: maxAge, qualityProblems: problems },
    };
  }

  const { stated, missing, codes } = findings(reading, maxAge);
  const states =
    stated.length > 0 ? `The document states ${listed(stated)}.` : 'The document states none of it.';
  // A policy saved before the setting existed has no value for it, which means not trusted.
  const trusted = input.policy.autoApprove.trustAddressProof === true;
  const allFound = codes.length === 0;
  const outcome: Pick<CheckResult, 'status' | 'detail' | 'warnings' | 'reasonCodes'> = !allFound
    ? {
        status: 'review',
        detail: `${states} ${missing.join(' ')} A person checks what was not found.`,
        warnings: missing,
        reasonCodes: codes,
      }
    : trusted
      ? {
          status: 'passed',
          detail: `${states} This is what the document says, not proof that it is genuine.`,
          warnings: [],
          reasonCodes: [],
        }
      : {
          status: 'review',
          detail: `${states} A forged PDF can state the same details, so a person confirms it looks genuine before it counts.`,
          warnings: ['A person must confirm the document looks genuine.'],
          reasonCodes: ['PROOF_OF_ADDRESS_NOT_ACCEPTED'],
        };
  return {
    ...base,
    ...outcome,
    data: {
      nameFound: reading.nameFound,
      address: reading.address,
      newestDate: reading.date.newest,
      ageDays: reading.date.ageDays,
      maxAgeDays: maxAge,
    },
  };
}
