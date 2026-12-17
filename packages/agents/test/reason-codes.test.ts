import { describe, expect, it } from 'vitest';
import {
  DeterministicDecisionAdapter,
  FixtureMediaAdapter,
  LocalSanctionsAdapter,
  type DocumentJudgment,
  type RegistryAdapter,
  type RegistryCompanyRecord,
  type ScreeningAdapter,
} from '@openkyc/adapters';
import {
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  ICAO_SPECIMEN_MRZ_TD3,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_QUESTIONNAIRE,
  STARTER_KYC_WORKFLOW,
  type PersonProfile,
} from '@openkyc/core';
import {
  EvidenceLedger,
  livenessFaceCheck,
  runCaseInvestigation,
  runDocumentSpecialist,
  runScreeningAndMediaSpecialist,
  type AgentAdapters,
  type CaseInvestigationInput,
  type DocumentReading,
  type FaceVerification,
} from '../src/index.ts';
import { agentAdapters as adapters } from './agent-adapters.ts';
import { codesOf, expectEveryNonPassCoded } from './reason-code-assertions.ts';

const NOW = new Date('2026-12-14T00:00:00Z');
const ANNA: PersonProfile = {
  fullName: 'Anna Maria Eriksson',
  dateOfBirth: '1974-08-12',
  nationality: 'UTO',
};
// The widely published example South African ID number, already used by the repo's other tests.
// A made-up number with a valid check digit could belong to a real person.
const ZA_EXAMPLE = '8001015009087';
const BORN_1980: PersonProfile = { ...ANNA, dateOfBirth: '1980-01-01' };
const SPECIMEN_PAGE: DocumentReading = {
  side: 'front',
  mrzLines: [...ICAO_SPECIMEN_MRZ_TD3],
  portraitFound: true,
  qualityProblems: [],
};

const personCase = (overrides: Partial<CaseInvestigationInput> = {}): CaseInvestigationInput => ({
  caseId: 'case_reason_codes',
  tenantId: 'org_reason_codes',
  subjectType: 'person',
  person: ANNA,
  documents: [],
  policy: DEFAULT_KYC_POLICY,
  workflow: STARTER_KYC_WORKFLOW,
  now: NOW,
  ...overrides,
});

async function idCheck(
  reading: DocumentReading,
  options: { person?: PersonProfile | null; now?: Date; model?: AgentAdapters['decisionModel'] } = {},
) {
  const { checks } = await runDocumentSpecialist(
    personCase({
      person: options.person === null ? undefined : (options.person ?? ANNA),
      documents: [{ id: 'doc', kind: 'id_document', filename: 'doc.jpg', reading }],
      now: options.now ?? NOW,
    }),
    adapters(options.model ? { decisionModel: options.model } : {}),
    new EvidenceLedger(NOW),
  );
  expectEveryNonPassCoded(checks);
  const check = checks.find((c) => c.kind === 'id_document');
  if (!check) throw new Error('No identity document check');
  return check;
}

const offline = async (): Promise<never> => {
  throw new Error('offline');
};

/** A decision model that sees tampering on every document. */
class SeesTampering extends DeterministicDecisionAdapter {
  override async judgeDocumentQuality(
    input: Parameters<DeterministicDecisionAdapter['judgeDocumentQuality']>[0],
  ): Promise<DocumentJudgment> {
    return { ...(await super.judgeDocumentQuality(input)), tamperRiskProbability: 0.9 };
  }
}

const zaBack = (code39: string, pdf417?: string): DocumentReading => ({
  side: 'back',
  barcodes: [
    { format: 'Code39', text: code39 },
    ...(pdf417 === undefined ? [] : [{ format: 'PDF417', text: pdf417 }]),
  ],
  qualityProblems: [],
});

const record = (status: string): RegistryCompanyRecord => ({
  provider: 'Specimen registry',
  jurisdiction: 'GB',
  registrationNumber: '00000000',
  legalName: 'Northwind Specimen Trading Ltd',
  status,
  officers: [],
  owners: [],
  raw: {},
});

const registry = (found: RegistryCompanyRecord | null): RegistryAdapter => ({
  descriptor: {
    id: 'specimen-registry',
    family: 'registry',
    name: 'Specimen registry',
    description: '',
    costTier: 'free',
    requiresCredentials: false,
  },
  supportsJurisdiction: () => true,
  lookupCompany: async () => found,
});

const companyCase = (websiteHtmlOverride?: string): CaseInvestigationInput => ({
  caseId: 'case_reason_codes_kyb',
  tenantId: 'org_reason_codes',
  subjectType: 'business',
  business: {
    legalName: 'Northwind Specimen Trading Ltd',
    jurisdiction: 'GB',
    registrationNumber: '00000000',
    website: 'https://northwind.example.com',
    declaredActivity: 'Wholesale logistics and industrial equipment distribution',
  },
  websiteHtmlOverride,
  documents: [],
  policy: DEFAULT_KYB_POLICY,
  workflow: STARTER_KYB_WORKFLOW,
  now: NOW,
});

describe('identity document reason codes', () => {
  it('marks the specimen passport', async () => {
    expect((await idCheck(SPECIMEN_PAGE)).reasonCodes).toEqual(['DOCUMENT_SPECIMEN']);
  });

  it('marks an expired document', async () => {
    const check = await idCheck(SPECIMEN_PAGE, { now: new Date('2031-01-01T00:00:00Z') });
    expect(check.status).toBe('failed');
    expect(check.reasonCodes).toContain('DOCUMENT_EXPIRED');
  });

  it('marks bad check digits, and trusts no field compared against them', async () => {
    const corrupted = [
      ICAO_SPECIMEN_MRZ_TD3[0],
      ICAO_SPECIMEN_MRZ_TD3[1].replace('L898902C36', 'L898902C39'),
    ];
    const check = await idCheck(
      { ...SPECIMEN_PAGE, mrzLines: corrupted },
      { person: { fullName: 'Other Person' } },
    );
    expect(check.reasonCodes).toContain('MRZ_CHECK_DIGITS_INVALID');
    expect(check.reasonCodes).not.toContain('NAME_MISMATCH');
  });

  it.each([
    [{ fullName: 'Northwind Example' }, 'NAME_MISMATCH'],
    [{ dateOfBirth: '1980-01-01' }, 'DATE_OF_BIRTH_MISMATCH'],
    [{ nationality: 'NLD' }, 'NATIONALITY_MISMATCH'],
    [{ idCountry: 'NLD' }, 'ISSUING_COUNTRY_MISMATCH'],
    [{ idNumber: 'X1234567' }, 'ID_NUMBER_MISMATCH'],
  ] as const)('maps the mismatch %o to %s', async (change, code) => {
    const check = await idCheck(SPECIMEN_PAGE, { person: { ...ANNA, ...change } });
    expect(check.reasonCodes).toEqual(['DOCUMENT_SPECIMEN', code]);
  });

  it('accepts the issuing country the application expects', async () => {
    expect((await idCheck(SPECIMEN_PAGE, { person: { ...ANNA, idCountry: 'UTO' } })).reasonCodes).toEqual([
      'DOCUMENT_SPECIMEN',
    ]);
  });

  it('marks a case with no personal details to compare', async () => {
    expect((await idCheck(SPECIMEN_PAGE, { person: null })).reasonCodes).toContain(
      'APPLICANT_DETAILS_MISSING',
    );
  });

  it('marks a poor photo', async () => {
    const check = await idCheck({ ...SPECIMEN_PAGE, qualityProblems: ['blurry'] });
    expect(check.reasonCodes).toContain('DOCUMENT_PHOTO_QUALITY_POOR');
  });

  it('marks tampering only when the model had nothing else to go on', async () => {
    const model = new SeesTampering();
    expect((await idCheck(SPECIMEN_PAGE, { model })).reasonCodes).toContain('DOCUMENT_TAMPERING_SUSPECTED');
    const mismatched = await idCheck(SPECIMEN_PAGE, {
      model,
      person: { ...ANNA, dateOfBirth: '1980-01-01' },
    });
    expect(mismatched.reasonCodes).not.toContain('DOCUMENT_TAMPERING_SUSPECTED');
  });

  it.each([
    [{ qualityProblems: [], notRead: 'vision_unavailable' as const }, ['DOCUMENT_READER_UNAVAILABLE']],
    [{ qualityProblems: [] }, ['DOCUMENT_DATA_NOT_FOUND']],
    [{ qualityProblems: ['dark'] }, ['DOCUMENT_DATA_NOT_FOUND', 'DOCUMENT_PHOTO_QUALITY_POOR']],
  ])('says why a document without an MRZ was not checked (%o)', async (reading, codes) => {
    expect((await idCheck(reading)).reasonCodes).toEqual(codes);
  });

  it.each([
    ['a valid number', zaBack(ZA_EXAMPLE), BORN_1980, ['ID_CARD_FRONT_NOT_VERIFIED']],
    ['a bad check digit', zaBack('8001015009086'), BORN_1980, ['ID_NUMBER_INVALID']],
    ['another birth date', zaBack(ZA_EXAMPLE), ANNA, ['DATE_OF_BIRTH_MISMATCH']],
    [
      'another number given',
      zaBack(ZA_EXAMPLE),
      { ...BORN_1980, idNumber: 'ZE184226B' },
      ['ID_NUMBER_MISMATCH'],
    ],
    [
      'barcodes that disagree',
      zaBack(ZA_EXAMPLE, 'SPECIMEN|0000000000000'),
      BORN_1980,
      ['ID_BARCODES_DISAGREE'],
    ],
  ])('codes a South African ID barcode with %s', async (_name, reading, person, codes) => {
    const check = await idCheck(reading, { person });
    expect(check.status).toBe('review');
    expect(check.reasonCodes).toEqual(codes);
  });
});

describe('liveness and face match reason codes', () => {
  const passed: FaceVerification = {
    liveness: { status: 'passed', method: 'builtin_head_turn', detail: 'Done.' },
    match: {
      similarity: 0.82,
      threshold: 0.363,
      reviewBelow: 0.5,
      portraitOnMrzImage: true,
      detail: 'Compared.',
    },
    evidenceIds: [],
  };
  const trusting = { ...DEFAULT_KYC_POLICY.autoApprove, trustBuiltInLiveness: true };
  const faceCheck = (face: FaceVerification | undefined, trustBuiltInLiveness = true) =>
    livenessFaceCheck(
      personCase({
        documents: [{ id: 'selfie', kind: 'selfie', filename: 'selfie.jpg' }],
        faceVerification: face,
        policy: { ...DEFAULT_KYC_POLICY, autoApprove: { ...trusting, trustBuiltInLiveness } },
      }),
      new EvidenceLedger(NOW),
    );
  const withMatch = (similarity: number | null): FaceVerification => ({
    ...passed,
    match: { ...passed.match, similarity },
  });
  const withLiveness = (status: 'failed' | 'not_run'): FaceVerification => ({
    ...passed,
    liveness: { ...passed.liveness, status },
  });

  it.each([
    ['no server verification', undefined, true, 'review', ['SELFIE_NOT_VERIFIED']],
    ['a failed challenge', withLiveness('failed'), true, 'review', ['LIVENESS_FAILED']],
    ['an unfinished challenge', withLiveness('not_run'), true, 'review', ['LIVENESS_NOT_RUN']],
    ['no comparison', withMatch(null), true, 'review', ['FACE_NOT_COMPARED']],
    ['a different face', withMatch(0.2), true, 'failed', ['FACE_MISMATCH']],
    ['a borderline face', withMatch(0.4), true, 'review', ['FACE_MATCH_UNCERTAIN']],
    [
      'built-in liveness the policy does not accept',
      passed,
      false,
      'review',
      ['LIVENESS_METHOD_NOT_ACCEPTED'],
    ],
    ['a clear pass', passed, true, 'passed', []],
  ] as const)('codes %s', (_name, face, trust, status, codes) => {
    const check = faceCheck(face, trust);
    expect(check?.status).toBe(status);
    expect(check?.reasonCodes).toEqual(codes);
  });

  it('keeps every finding when several apply', () => {
    const check = faceCheck({ ...withLiveness('failed'), match: { ...passed.match, similarity: 0.2 } });
    expect(check?.reasonCodes).toEqual(['LIVENESS_FAILED', 'FACE_MISMATCH']);
  });
});

describe('screening and media reason codes', () => {
  const listing: ScreeningAdapter = {
    descriptor: new LocalSanctionsAdapter(async () => []).descriptor,
    coverage: async () => ({ ready: true, detail: 'specimen list' }),
    screen: async (query) =>
      (['sanctions', 'pep', 'watchlist'] as const).map((category) => ({
        id: `cand_${category}`,
        listName: `SPECIMEN_${category.toUpperCase()}`,
        category,
        matchedName: query.name,
        matchScore: 0.95,
        riskScore: 0.9,
        programs: ['SPECIMEN'],
        raw: {},
      })),
  };
  const media = new FixtureMediaAdapter({
    'anna maria eriksson': [
      {
        title: 'Anna Maria Eriksson indicted in money laundering case',
        url: 'https://news.example.com/specimen',
        domain: 'news.example.com',
        snippet: 'Prosecutors say Anna Maria Eriksson ran a fraud scheme.',
      },
    ],
  });
  const target = { name: ANNA.fullName, kind: 'person' as const, role: 'Applicant' };

  it('codes each kind of possible match and adverse media', async () => {
    const { checks, matches } = await runScreeningAndMediaSpecialist(
      [target],
      adapters({ screening: listing, media }),
      new EvidenceLedger(NOW),
      true,
    );
    expectEveryNonPassCoded(checks);
    expect(codesOf(checks, 'sanctions_pep')).toEqual([
      'POSSIBLE_SANCTIONS_MATCH',
      'POSSIBLE_PEP_MATCH',
      'POSSIBLE_WATCHLIST_MATCH',
    ]);
    expect(codesOf(checks, 'adverse_media')).toEqual(['ADVERSE_MEDIA_FOUND']);
    expect(matches.map((match) => match.details['sourceEntryId'])).toEqual([
      'cand_sanctions',
      'cand_pep',
      'cand_watchlist',
    ]);
  });

  it('codes a screening with no name to screen', async () => {
    const { checks } = await runScreeningAndMediaSpecialist(
      [],
      adapters({ screening: listing }),
      new EvidenceLedger(NOW),
      false,
    );
    expect(codesOf(checks, 'sanctions_pep')).toEqual(['NO_NAME_TO_SCREEN']);
  });
});

describe('registry reason codes', () => {
  it('codes a company the registry does not know', async () => {
    const output = await runCaseInvestigation(companyCase(), adapters({ registries: [registry(null)] }));
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'company_registry')).toEqual(['COMPANY_NOT_FOUND']);
  });

  it('codes an inactive company with no officers, no owners and an unrelated website', async () => {
    const output = await runCaseInvestigation(
      companyCase('A darknet marketplace for rare stamps.'),
      adapters({ registries: [registry(record('dissolved'))] }),
    );
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'company_registry')).toEqual(['COMPANY_NOT_ACTIVE']);
    expect(codesOf(output.checks, 'directors')).toEqual(['NO_DIRECTORS_LISTED']);
    expect(codesOf(output.checks, 'ownership_ubo')).toEqual(['BENEFICIAL_OWNER_NOT_RESOLVED']);
    expect(codesOf(output.checks, 'business_activity')).toEqual([
      'BUSINESS_ACTIVITY_MISMATCH',
      'PROHIBITED_ACTIVITY_SUSPECTED',
    ]);
  });

  it('reviews an active registry record for a different named company', async () => {
    const unrelated = { ...record('active'), legalName: 'Unrelated Specimen Ventures Ltd' };
    const output = await runCaseInvestigation(companyCase(), adapters({ registries: [registry(unrelated)] }));
    const match = output.checks.find((check) => check.kind === 'company_registry');
    expect(match?.status).toBe('review');
    expect(match?.reasonCodes).toContain('COMPANY_NAME_MISMATCH');
    expect(match?.detail).toContain('different');
    expect(output.checks.some((check) => check.kind === 'ownership_ubo')).toBe(false);
    expect(output.recommendation.claims.some((claim) => claim.text.includes('names differ'))).toBe(true);
    expectEveryNonPassCoded(output.checks);
  });

  it('reviews a registry record with no verified company name', async () => {
    const unnamed = { ...record('active'), legalName: '' };
    const output = await runCaseInvestigation(companyCase(), adapters({ registries: [registry(unnamed)] }));
    expect(codesOf(output.checks, 'company_registry')).toEqual(['COMPANY_NAME_NOT_RETURNED']);
    expect(output.checks.find((check) => check.kind === 'company_registry')?.status).toBe('review');
  });

  it('holds an otherwise identified UBO when a controlling corporate owner cannot be resolved', async () => {
    const root: RegistryCompanyRecord = {
      ...record('active'),
      owners: [
        { name: 'Invented Founder', kind: 'person', ownershipPercent: 30, jurisdiction: 'GB' },
        { name: 'Opaque Holdings Ltd', kind: 'company', ownershipPercent: 70 },
      ],
    };
    const output = await runCaseInvestigation(companyCase(), adapters({ registries: [registry(root)] }));
    const ownership = output.checks.find((check) => check.kind === 'ownership_ubo');
    expect(ownership?.status).toBe('review');
    expect(ownership?.reasonCodes).toEqual(['BENEFICIAL_OWNER_NOT_RESOLVED']);
    const ownershipClaim = output.recommendation.claims.find((claim) =>
      claim.text.includes('beneficial owner'),
    );
    expect(ownershipClaim?.tone).toBe('warning');
    expect(ownershipClaim?.text).toContain('unresolved');
    expectEveryNonPassCoded(output.checks);
  });

  it('codes a prohibited activity on a website that matches the declared one', async () => {
    const output = await runCaseInvestigation(
      companyCase('Wholesale logistics and industrial equipment distribution, and an unlicensed casino.'),
      adapters({ registries: [registry(record('active'))] }),
    );
    expect(codesOf(output.checks, 'business_activity')).toEqual(['PROHIBITED_ACTIVITY_SUSPECTED']);
  });

  it('codes a website that could not be read', async () => {
    const output = await runCaseInvestigation(
      companyCase(),
      adapters({
        registries: [registry(record('active'))],
        fetchImpl: offline,
      }),
    );
    expect(codesOf(output.checks, 'business_activity')).toEqual(['WEBSITE_NOT_RETRIEVED']);
  });
});

describe('questionnaire and device reason codes', () => {
  it('codes an incomplete questionnaire and a headless browser', async () => {
    const output = await runCaseInvestigation(
      personCase({
        questionnaire: { template: STARTER_KYC_QUESTIONNAIRE, answers: {} },
        deviceIpInput: { ipAddress: '198.51.100.20', userAgent: 'HeadlessChrome/128.0' },
      }),
      adapters(),
    );
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'questionnaire')).toContain('QUESTIONNAIRE_INCOMPLETE');
    expect(codesOf(output.checks, 'device_ip')).toEqual(['AUTOMATED_BROWSER']);
  });

  it('codes a connection far from the country that issued the passport', async () => {
    // The specimen's zone with South Africa as the issuing state; no check digit covers it.
    const southAfricanPage: DocumentReading = {
      ...SPECIMEN_PAGE,
      mrzLines: ICAO_SPECIMEN_MRZ_TD3.map((line) => line.replaceAll('UTO', 'ZAF')),
    };
    const output = await runCaseInvestigation(
      personCase({
        documents: [{ id: 'doc', kind: 'id_document', filename: 'doc.jpg', reading: southAfricanPage }],
        deviceIpInput: {
          ipAddress: '203.0.113.9',
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
          placed: { countryCode: 'GB', latitude: 51.5, longitude: -0.12, locationStatus: 'found' },
        },
      }),
      adapters(),
    );
    const device = output.checks.find((c) => c.kind === 'device_ip');
    expect(device?.status).toBe('review');
    expect(codesOf(output.checks, 'device_ip')).toEqual(['IP_FAR_FROM_DOCUMENT_COUNTRY']);
  });

  it('codes questionnaire answers that trigger a rule', async () => {
    const output = await runCaseInvestigation(
      personCase({
        questionnaire: {
          template: STARTER_KYC_QUESTIONNAIRE,
          answers: {
            employment_status: 'self_employed',
            source_of_funds: ['crypto'],
            crypto_details: 'Bought on an exchange',
            expected_monthly_volume_usd: 80000,
            is_pep: true,
            pep_role: 'Municipal council member',
            us_tax_person: false,
          },
        },
      }),
      adapters(),
    );
    expectEveryNonPassCoded(output.checks);
    expect(codesOf(output.checks, 'questionnaire')).toEqual(['QUESTIONNAIRE_RULE_TRIGGERED']);
  });
});
