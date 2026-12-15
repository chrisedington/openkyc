import { describe, expect, it } from 'vitest';
import {
  countriesIn,
  countryCode,
  DEFAULT_KYC_POLICY,
  evaluatePolicy,
  evaluateWorkflowBranches,
  PolicyConfigSchema,
  STARTER_KYC_WORKFLOW,
  WorkflowDefinitionSchema,
  type WorkflowDefinition,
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
