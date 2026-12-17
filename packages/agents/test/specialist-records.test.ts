import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalSanctionsAdapter,
  type RecordCheckAdapter,
  type RecordCheckAnswer,
  type RecordCheckRequest,
} from '@openkyc/adapters';
import {
  DEFAULT_KYC_POLICY,
  diditRecordService,
  STARTER_KYC_WORKFLOW,
  type CheckResult,
  type PersonProfile,
  type RecordService,
} from '@openkyc/core';
import {
  documentIdentity,
  EvidenceLedger,
  runCaseInvestigation,
  runRecordsSpecialist,
  type CaseInvestigationInput,
} from '../src/index.ts';

const service = (id: string) => diditRecordService(id) as RecordService;

/** A record provider that answers from a table and keeps what it was asked. */
function fakeProvider(answers: Record<string, Partial<RecordCheckAnswer>> = {}) {
  const asked: RecordCheckRequest[] = [];
  const adapter: RecordCheckAdapter = {
    descriptor: {
      id: 'didit',
      family: 'identity_records',
      name: 'Didit record checks',
      description: '',
      costTier: 'low_cost',
      requiresCredentials: true,
    },
    check: async (request) => {
      asked.push(request);
      return { serviceId: request.service.id, outcome: 'match', fields: {}, ...answers[request.service.id] };
    },
  };
  return { asked, adapter };
}

// Invented people only.
const ukPerson = (over: Partial<PersonProfile> = {}): PersonProfile => ({
  fullName: 'Anna Maria Eriksson',
  dateOfBirth: '1984-03-12',
  nationality: 'GB',
  address: { line1: '1 Test Street', city: 'Testville', postalCode: 'TE1 1ST', country: 'GB' },
  ...over,
});

const input = (over: Partial<CaseInvestigationInput> = {}): CaseInvestigationInput => ({
  caseId: 'case_records',
  tenantId: 'org_records',
  subjectType: 'person',
  recordConsent: true,
  person: ukPerson(),
  documents: [],
  policy: {
    ...DEFAULT_KYC_POLICY,
    requiredChecks: [...DEFAULT_KYC_POLICY.requiredChecks, 'identity_records'],
  },
  workflow: STARTER_KYC_WORKFLOW,
  runId: 'job_1',
  ...over,
});

const run = (
  sources: Parameters<typeof runRecordsSpecialist>[2],
  over: Partial<CaseInvestigationInput> = {},
  doc?: CheckResult,
) => runRecordsSpecialist(input(over), doc, sources, new EvidenceLedger(new Date('2026-12-17T00:00:00Z')));

describe('the record check', () => {
  it('does not send personal details without a recorded applicant agreement', async () => {
    const { asked, adapter } = fakeProvider();
    const { check } = await run([{ adapter, services: [service('gbr_kingdom_credit_bureau')] }], {
      recordConsent: false,
    });
    expect(asked).toHaveLength(0);
    expect(check).toMatchObject({ status: 'review', reasonCodes: ['RECORD_CONSENT_REQUIRED'] });
  });

  it('goes to a person, asking nothing, when no record provider is set up', async () => {
    const { check, claim } = await run([]);
    expect(check).toMatchObject({
      kind: 'identity_records',
      status: 'review',
      reasonCodes: ['PROVIDER_NOT_CONFIGURED'],
    });
    expect(claim).toBeUndefined();
  });

  it("goes to a person, asking nothing, when no check that is on covers the person's countries", async () => {
    const { asked, adapter } = fakeProvider();
    const { check } = await run([{ adapter, services: [service('usa_states_residential')] }]);
    expect(asked).toHaveLength(0);
    expect(check).toMatchObject({ status: 'review', reasonCodes: ['RECORD_NOT_COVERED'] });
  });

  it('passes when every source that applies confirms the details, citing each one', async () => {
    const { asked, adapter } = fakeProvider();
    const { check, claim } = await run([
      {
        adapter,
        services: [
          service('gbr_kingdom_residential'),
          service('gbr_kingdom_credit_bureau'),
          service('nga_passport'),
        ],
      },
    ]);
    expect(asked.map((r) => r.service.id)).toEqual(['gbr_kingdom_residential', 'gbr_kingdom_credit_bureau']);
    expect(asked.every((r) => r.consent)).toBe(true);
    expect(check.status).toBe('passed');
    expect(check.evidenceIds).toHaveLength(2);
    expect(claim?.evidenceIds).toEqual(check.evidenceIds);
    expect(claim?.text).toContain('not that the applicant is that person');
    // The name and address were typed, not read off a document: the reviewer is told.
    expect(check.warnings.join(' ')).toContain('as typed in the application');
  });

  it('sends a mismatch, an unanswered source and a missing detail to a person, worst first', async () => {
    const { asked, adapter } = fakeProvider({
      gbr_kingdom_credit_bureau: { outcome: 'no_match', fields: { full_name: 'no_match' } },
      gbr_kingdom_residential: { outcome: 'unavailable', problem: 'Didit did not answer in time.' },
    });
    const { check } = await run([
      {
        adapter,
        services: [
          service('gbr_kingdom_residential'),
          service('gbr_kingdom_credit_bureau'),
          service('gbr_kingdom_phone_2'),
        ],
      },
    ]);
    // The phone check needs a phone number the case does not have, so it is not asked or billed.
    expect(asked.map((r) => r.service.id)).not.toContain('gbr_kingdom_phone_2');
    expect(check.status).toBe('review');
    expect(check.reasonCodes).toEqual(
      expect.arrayContaining(['RECORD_NOT_CONFIRMED', 'RECORD_SOURCE_UNAVAILABLE', 'RECORD_DETAILS_MISSING']),
    );
    expect(check.detail).toBe('United Kingdom credit bureau: no matching record.');
    expect(check.riskPoints).toBe(35);
  });

  it('turns a source that throws into an unanswered check, not a failed investigation', async () => {
    const adapter: RecordCheckAdapter = {
      ...fakeProvider().adapter,
      check: async () => {
        throw new Error('boom');
      },
    };
    const { check } = await run([{ adapter, services: [service('gbr_kingdom_residential')] }]);
    expect(check).toMatchObject({ status: 'review', reasonCodes: ['RECORD_SOURCE_UNAVAILABLE'] });
  });

  it('asks again with the same key in a retried run, and with a new key in a new run', async () => {
    const first = fakeProvider();
    await run([{ adapter: first.adapter, services: [service('gbr_kingdom_residential')] }]);
    await run([{ adapter: first.adapter, services: [service('gbr_kingdom_residential')] }]);
    await run([{ adapter: first.adapter, services: [service('gbr_kingdom_residential')] }], {
      runId: 'job_2',
    });
    const [a, b, c] = first.asked.map((r) => r.idempotencyKey);
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it('sends what the server read off a passport, not what was typed', async () => {
    const doc: CheckResult = {
      id: 'chk_id',
      kind: 'id_document',
      label: 'Identity document',
      status: 'passed',
      detail: '',
      evidenceIds: [],
      riskPoints: 0,
      warnings: [],
      reasonCodes: [],
      data: {
        source: 'mrz',
        mrz: {
          checkDigitsValid: true,
          documentCode: 'P',
          issuingState: 'GBR',
          firstName: 'ANNA MARIA',
          lastName: 'ERIKSSON',
          birthDate: '1984-03-12',
          sex: 'female',
          nationality: 'GBR',
          documentNumber: '123456789',
          expirationDate: '2030-01-01',
          optionalData: [],
        },
      },
    };
    const { asked, adapter } = fakeProvider();
    await run(
      [{ adapter, services: [service('gbr_kingdom_credit_bureau')] }],
      { person: ukPerson({ fullName: 'Someone Else' }) },
      doc,
    );
    expect(asked[0]?.values).toMatchObject({ first_name: 'ANNA MARIA', last_name: 'ERIKSSON' });
  });

  it('runs inside an investigation only when the flow asks for it, and only for a person', async () => {
    const { asked, adapter } = fakeProvider();
    const adapters = {
      registries: [],
      screening: new LocalSanctionsAdapter(async () => []),
      media: null,
      decisionModel: new DeterministicDecisionAdapter(),
      llm: new DeterministicModelAdapter(),
      deviceIp: new BuiltinDeviceIpAdapter(),
      records: [{ adapter, services: [service('gbr_kingdom_residential')] }],
    };
    const off = await runCaseInvestigation(input({ policy: DEFAULT_KYC_POLICY }), adapters);
    expect(off.checks.some((c) => c.kind === 'identity_records')).toBe(false);
    const on = await runCaseInvestigation(input(), adapters);
    expect(on.checks.find((c) => c.kind === 'identity_records')?.status).toBe('passed');
    expect(asked).toHaveLength(1);
  });
});

describe('what a document check read and trusted', () => {
  const now = new Date('2026-12-17T00:00:00Z');
  const withData = (data: Record<string, unknown>): CheckResult => ({
    id: 'c',
    kind: 'id_document',
    label: '',
    status: 'review',
    detail: '',
    evidenceIds: [],
    riskPoints: 0,
    warnings: [],
    reasonCodes: [],
    data,
  });

  it('keeps nothing from an MRZ whose check digits fail', () => {
    expect(
      documentIdentity(
        withData({ source: 'mrz', mrz: { checkDigitsValid: false, documentCode: 'P', issuingState: 'GBR' } }),
        now,
      ),
    ).toBeUndefined();
  });

  it('reads a valid South African ID number from the barcode, and nothing from an invalid one', () => {
    expect(
      documentIdentity(withData({ source: 'za_id_barcode', idNumber: '8001015009087' }), now),
    ).toMatchObject({
      country: 'ZAF',
      nationalNumber: '8001015009087',
      dateOfBirth: '1980-01-01',
    });
    expect(
      documentIdentity(withData({ source: 'za_id_barcode', idNumber: '8001015009088' }), now),
    ).toBeUndefined();
  });
});
