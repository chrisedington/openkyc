import { describe, expect, it } from 'vitest';
import {
  BusinessProfileSchema,
  countriesIn,
  COUNTRY_CODES,
  countryCode,
  crossCheckMrzAgainstProfile,
  DEFAULT_KYC_POLICY,
  evaluatePolicy,
  evaluateWorkflowBranches,
  ICAO_SPECIMEN_MRZ_TD3,
  PersonProfileSchema,
  PolicyConfigSchema,
  scoreWatchlistCandidate,
  STARTER_KYC_WORKFLOW,
  type WorkflowDefinition,
  validateMrz,
  WorkflowDefinitionSchema,
} from '../src/index.ts';

const noChecks = { checks: [], matches: [] } as const;

const withBranch = (countries: string[]): WorkflowDefinition => ({
  ...STARTER_KYC_WORKFLOW,
  branches: [
    {
      id: 'br-country',
      name: 'Listed country',
      sourceNodeId: 's-id',
      condition: { kind: 'country_in', countries },
      action: { kind: 'route_review', reason: 'A listed country needs a person to look.' },
    },
  ],
});

const branchReasons = (workflow: WorkflowDefinition, countries: string[]) =>
  evaluateWorkflowBranches(workflow, {
    countries,
    riskScore: 0,
    questionnaireFlags: { review: false, edd: false, secondApproval: false },
    checkStatuses: {},
    possibleMatchCount: 0,
    deviceIsVpnOrTor: false,
  }).forceReviewReasons;

describe('country codes', () => {
  it('reads a country however it is written', () => {
    expect(countryCode('IRN')).toBe('IR');
    expect(countryCode('ir')).toBe('IR');
    expect(countryCode('PRK')).toBe('KP');
    // Passports: Germany's single letter, British nationals' own codes, and the MRZ filler.
    expect(countryCode('D<<')).toBe('DE');
    expect(countryCode('GBD')).toBe('GB');
    expect(countryCode('RKS')).toBe('XK');
    // A registry jurisdiction names the country first.
    expect(countryCode('us_de')).toBe('US');
    // The specimen passport keeps its own code; nonsense names no country.
    expect(countryCode('UTO')).toBe('UTO');
    expect(countryCode('ZZZ')).toBeUndefined();
    expect(countryCode('')).toBeUndefined();
  });

  it('finds a country in a list written in the other form', () => {
    expect(countriesIn(['GBR', 'IRN', undefined], ['IR', 'KP'])).toEqual(['IR']);
    expect(countriesIn(['IR', 'IRN'], ['IRN'])).toEqual(['IR']);
    expect(countriesIn(['GB'], ['IR'])).toEqual([]);
  });
});

describe('high-risk countries in a policy', () => {
  it('flag a passport whose three-letter code is on the two-letter list', () => {
    const out = evaluatePolicy({ policy: DEFAULT_KYC_POLICY, ...noChecks, subjectCountries: ['IRN'] });
    expect(out.policyNotes.join(' ')).toContain('IR is marked high risk');
    expect(out.riskScore).toBeGreaterThanOrEqual(35);
  });

  it('flag any of the countries a case names, not only the first', () => {
    // Declared British, holding a North Korean passport.
    const out = evaluatePolicy({ policy: DEFAULT_KYC_POLICY, ...noChecks, subjectCountries: ['GB', 'PRK'] });
    expect(out.policyNotes.join(' ')).toContain('KP is marked high risk');
    const clear = evaluatePolicy({
      policy: DEFAULT_KYC_POLICY,
      ...noChecks,
      subjectCountries: ['GB', 'GBR'],
    });
    expect(clear.riskScore).toBe(0);
  });

  it('refuses a code that names no country, which would match nothing', () => {
    const parsed = PolicyConfigSchema.safeParse({ ...DEFAULT_KYC_POLICY, highRiskCountries: ['IR', 'Iran'] });
    expect(parsed.success).toBe(false);
    expect(PolicyConfigSchema.safeParse({ ...DEFAULT_KYC_POLICY, highRiskCountries: ['IRN'] }).success).toBe(
      true,
    );
  });
});

describe('country branches in a flow', () => {
  it('match a country in either form, among all the case names', () => {
    expect(branchReasons(withBranch(['IR']), ['GB', 'IRN'])).toHaveLength(1);
    expect(branchReasons(withBranch(['IRN']), ['ir'])).toHaveLength(1);
    expect(branchReasons(withBranch(['IR']), ['GB'])).toHaveLength(0);
  });

  it('refuse a code that names no country', () => {
    expect(WorkflowDefinitionSchema.safeParse(withBranch(['Persia'])).success).toBe(false);
  });
});

const passport = (nationality: string) => ({
  ...validateMrz([...ICAO_SPECIMEN_MRZ_TD3], new Date('2026-12-14T00:00:00Z')),
  nationality,
});

const score = (listed: string) =>
  scoreWatchlistCandidate(
    { name: 'Invented Person', nationality: 'IRN' },
    { name: 'Invented Person', nationality: listed },
  );

describe('countries compared elsewhere', () => {
  it('a declared nationality agrees with the passport in the other form', () => {
    // These used to differ: the check only accepted a two-letter code that began the three-letter one.
    for (const [declared, onPassport] of [
      ['IE', 'IRL'],
      ['AT', 'AUT'],
      ['KP', 'PRK'],
      ['GB', 'GBD'],
    ] as const) {
      expect([
        declared,
        crossCheckMrzAgainstProfile(passport(onPassport), { nationality: declared }).matched,
      ]).toEqual([declared, true]);
    }
    expect(crossCheckMrzAgainstProfile(passport('FRA'), { nationality: 'GB' }).mismatchedFields).toEqual([
      'nationality',
    ]);
  });

  it('a watchlist nationality in the other form is the same, and one it cannot read lowers nothing', () => {
    expect(score('IR').nationalityMatch).toBe(true);
    expect(score('Iran').nationalityMatch).toBeNull();
    expect(score('VE').nationalityMatch).toBe(false);
  });

  it('a case is opened only with countries that can be read', () => {
    expect(PersonProfileSchema.safeParse({ fullName: 'Invented Applicant', nationality: 'ZZ' }).success).toBe(
      false,
    );
    expect(PersonProfileSchema.safeParse({ fullName: 'Invented Applicant', nationality: 'UK' }).success).toBe(
      true,
    );
    expect(PersonProfileSchema.safeParse({ fullName: 'Invented Applicant', idCountry: 'UTO' }).success).toBe(
      true,
    );
    expect(
      BusinessProfileSchema.safeParse({ legalName: 'Invented Ltd', jurisdiction: 'us_de' }).success,
    ).toBe(true);
    expect(
      BusinessProfileSchema.safeParse({ legalName: 'Invented Ltd', jurisdiction: 'Atlantis' }).success,
    ).toBe(false);
  });
});

describe('the countries a person can pick', () => {
  it('lists every country once, Kosovo included, and no specimen or stateless code', () => {
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length);
    expect(COUNTRY_CODES).toContain('XK');
    expect(COUNTRY_CODES).toContain('ZA');
    for (const code of ['UTO', 'XXA', 'EUE']) expect(COUNTRY_CODES).not.toContain(code);
  });
});
