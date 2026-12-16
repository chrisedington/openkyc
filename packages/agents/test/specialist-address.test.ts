import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KYC_POLICY,
  STARTER_KYC_WORKFLOW,
  type AddressProofReading,
  type CheckResult,
  type PolicyConfig,
} from '@openkyc/core';
import { EvidenceLedger } from '../src/ledger.ts';
import { proofOfAddressCheck } from '../src/specialist-address.ts';
import type { CaseInvestigationInput } from '../src/types.ts';

const judged = (
  over: Partial<Extract<AddressProofReading, { status: 'judged' }>> = {},
): AddressProofReading => ({
  evidenceId: 'ev_poa',
  status: 'judged',
  nameFound: true,
  address: 'found',
  date: { status: 'recent', newest: '2026-12-02', ageDays: 14 },
  ...over,
});

const TRUSTING = {
  ...DEFAULT_KYC_POLICY,
  autoApprove: { ...DEFAULT_KYC_POLICY.autoApprove, trustAddressProof: true },
};

const check = (
  addressProof?: AddressProofReading,
  filename = 'statement.pdf',
  policy: PolicyConfig = TRUSTING,
): CheckResult => {
  const input: CaseInvestigationInput = {
    caseId: 'case_poa',
    tenantId: 'org_poa',
    subjectType: 'person',
    person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
    documents: [{ id: 'ev_poa', kind: 'proof_of_address', filename }],
    policy,
    workflow: STARTER_KYC_WORKFLOW,
    addressProof,
  };
  const result = proofOfAddressCheck(input, new EvidenceLedger(new Date('2026-12-16T10:00:00Z')));
  if (!result) throw new Error('expected a proof of address check');
  return result;
};

describe('the proof of address check', () => {
  it('passes when the document states the name, the address and a recent date, and cites the file', () => {
    const result = check(judged());
    expect(result.status).toBe('passed');
    expect(result.reasonCodes).toEqual([]);
    expect(result.detail).toMatch(
      /states the applicant's name, the address the business sent and a date 14 days/,
    );
    expect(result.detail).toMatch(/not proof that it is genuine/);
    expect(result.evidenceIds).toContain('ev_poa');
    expect(result.data).toEqual({
      nameFound: true,
      address: 'found',
      newestDate: '2026-12-02',
      ageDays: 14,
      maxAgeDays: DEFAULT_KYC_POLICY.proofOfAddressMaxAgeDays,
    });
  });

  it.each([
    [{ nameFound: false }, ['PROOF_OF_ADDRESS_NAME_NOT_FOUND']],
    [{ address: 'not_found' as const }, ['PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND']],
    [{ address: 'not_given' as const }, ['PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS']],
    [
      { date: { status: 'too_old' as const, newest: '2026-06-02', ageDays: 197 } },
      ['PROOF_OF_ADDRESS_TOO_OLD'],
    ],
    [
      { date: { status: 'not_found' as const, newest: null, ageDays: null } },
      ['PROOF_OF_ADDRESS_DATE_NOT_FOUND'],
    ],
    [
      { nameFound: false, address: 'not_found' as const },
      ['PROOF_OF_ADDRESS_NAME_NOT_FOUND', 'PROOF_OF_ADDRESS_ADDRESS_NOT_FOUND'],
    ],
  ])('sends %o to a person with its codes', (over, codes) => {
    const result = check(judged(over));
    expect(result.status).toBe('review');
    expect(result.reasonCodes).toEqual(codes);
    expect(result.evidenceIds).toContain('ev_poa');
  });

  it('asks a person to confirm it looks genuine when the policy does not trust a reading', () => {
    const { trustAddressProof: _dropped, ...older } = DEFAULT_KYC_POLICY.autoApprove;
    const savedBefore = { ...DEFAULT_KYC_POLICY, autoApprove: older } as unknown as PolicyConfig;
    for (const policy of [DEFAULT_KYC_POLICY, savedBefore]) {
      const result = check(judged(), 'statement.pdf', policy);
      expect(result).toMatchObject({ status: 'review', reasonCodes: ['PROOF_OF_ADDRESS_NOT_ACCEPTED'] });
      expect(result.detail).toMatch(
        /^The document states the applicant's name, the address the business sent/,
      );
      expect(result.detail).toMatch(/a person confirms it looks genuine/);
      expect(result.evidenceIds).toContain('ev_poa');
    }
  });

  it('names only what is missing, trusted or not', () => {
    const result = check(judged({ nameFound: false }), 'statement.pdf', DEFAULT_KYC_POLICY);
    expect(result.reasonCodes).toEqual(['PROOF_OF_ADDRESS_NAME_NOT_FOUND']);
  });

  it('still says what was found when the business sent no address', () => {
    const result = check(judged({ address: 'not_given' }));
    expect(result.detail).toMatch(/states the applicant's name and a date 14 days before it was sent/);
    expect(result.detail).toMatch(/sent no address/);
  });

  it('asks a person, saying why, when the PDF was not read', () => {
    const result = check({ evidenceId: 'ev_poa', status: 'not_read', why: 'no_text' });
    expect(result).toMatchObject({ status: 'review', reasonCodes: ['PROOF_OF_ADDRESS_NOT_READ'] });
    expect(result.detail).toMatch(/images only/);
    expect(result.data).toMatchObject({ notRead: 'no_text' });
  });

  it('keeps a photo on the path it had, and ignores a reading of another file', () => {
    expect(check(undefined, 'statement.jpg')).toMatchObject({
      status: 'review',
      reasonCodes: ['PROOF_OF_ADDRESS_NOT_READ'],
      data: { notRead: 'not_supported' },
    });
    expect(check({ ...judged(), evidenceId: 'ev_older' })).toMatchObject({
      status: 'review',
      reasonCodes: ['PROOF_OF_ADDRESS_NOT_READ'],
    });
  });
});
