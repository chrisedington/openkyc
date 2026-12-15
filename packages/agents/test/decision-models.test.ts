import { describe, expect, it } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  ConsensusDecisionAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  FixtureMediaAdapter,
  FixtureRegistryAdapter,
  LocalSanctionsAdapter,
  type AdverseMediaJudgment,
  type DecisionModelAdapter,
} from '@openkyc/adapters';
import {
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  activityAnswers,
  adverseArticleAnswers,
  documentAnswers,
  ICAO_SPECIMEN_MRZ_TD3,
  JUDGMENT_LINES,
  STARTER_KYB_WORKFLOW,
  STARTER_KYC_WORKFLOW,
  type WorkflowDefinition,
} from '@openkyc/core';
import { runCaseInvestigation, type AgentAdapters, type CaseInvestigationInput } from '../src/index.ts';
import { expectEveryNonPassCoded } from './reason-code-assertions.ts';

// Several decision models judging one case: one model's concern is enough to send it to a person,
// and a model that does not answer sends the check to a person without failing the investigation.

const ARTICLE = {
  title: 'Local firm opens new office',
  url: 'https://news.example.com/office',
  domain: 'news.example.com',
  snippet: 'Anna Maria Eriksson cut the ribbon.',
};

interface FakeJudge {
  /** How relevant every article is, or the error the media question fails with. */
  media?: number | Error;
  screening?: Error;
  document?: Error;
  /** The tamper risk the model sees in every document. */
  tamperRisk?: number;
  /** How the model reads every website against its declared activity, or the error it fails with. */
  activity?: Error | { matches: number; prohibited: number };
  /** Sees what the document question was sent. */
  onDocument?: (input: Parameters<DecisionModelAdapter['judgeDocumentQuality']>[0]) => void;
}

// A decision model with fixed answers, falling back to the built-in rules, that can fail by question.
function fakeJudge(id: string, fake: FakeJudge): DecisionModelAdapter {
  const rules = new DeterministicDecisionAdapter();
  return {
    descriptor: { ...rules.descriptor, id },
    judgeScreeningMatch: async (input) => {
      if (fake.screening) throw fake.screening;
      return rules.judgeScreeningMatch(input);
    },
    judgeDocumentQuality: async (input) => {
      fake.onDocument?.(input);
      if (fake.document) throw fake.document;
      const judgment = await rules.judgeDocumentQuality(input);
      return fake.tamperRisk === undefined
        ? judgment
        : { ...judgment, tamperRiskProbability: fake.tamperRisk, modelId: id };
    },
    judgeBusinessActivity: async (input) => {
      if (fake.activity instanceof Error) throw fake.activity;
      const judgment = await rules.judgeBusinessActivity(input);
      return fake.activity
        ? {
            ...judgment,
            matchesDeclaredActivityProbability: fake.activity.matches,
            prohibitedRiskProbability: fake.activity.prohibited,
            modelId: id,
          }
        : judgment;
    },
    judgeAdverseMedia: async (input): Promise<AdverseMediaJudgment> => {
      if (fake.media instanceof Error) throw fake.media;
      if (fake.media === undefined) return rules.judgeAdverseMedia(input);
      return {
        relevantFinancialCrimeProbability: fake.media,
        severity: fake.media > 0.5 ? 'moderate' : 'none',
        modelId: id,
      };
    },
  };
}

const mediaJudge = (id: string, relevance: number | Error) => fakeJudge(id, { media: relevance });

const listed = (primaryName: string) => ({
  id: `entry_${primaryName.length}`,
  sourceList: 'Utopia list',
  category: 'sanctions' as const,
  entityType: 'person' as const,
  primaryName,
  aliases: [],
  programs: ['TEST'],
});

// By default a loaded list with no one like the applicant on it, so screening runs and finds nothing.
const adaptersWith = (
  decisionModel: DecisionModelAdapter,
  onList = 'Zebulon Quarrington',
): AgentAdapters => ({
  registries: [],
  screening: new LocalSanctionsAdapter(async () => [listed(onList)]),
  media: new FixtureMediaAdapter({ 'anna maria eriksson': [ARTICLE] }),
  decisionModel,
  llm: new DeterministicModelAdapter(),
  deviceIp: new BuiltinDeviceIpAdapter(),
});

// A flow that runs only screening and adverse media, so the media judgment decides the outcome.
const mediaOnly: WorkflowDefinition = {
  ...STARTER_KYC_WORKFLOW,
  steps: STARTER_KYC_WORKFLOW.steps.map((s) => ({
    ...s,
    enabled: s.kind === 'sanctions_screening' || s.kind === 'adverse_media',
  })),
  branches: [],
};

// The ICAO specimen with XXA (an ICAO code for no country) in place of Utopia, so it is read as a real
// document rather than a specimen. Nationality is outside every check digit, which stay valid.
const NON_SPECIMEN_MRZ = ICAO_SPECIMEN_MRZ_TD3.map((line) => line.replace('UTO', 'XXA'));

const passport = (mrzLines: readonly string[]): CaseInvestigationInput['documents'] => [
  {
    id: 'doc_passport',
    kind: 'id_document',
    filename: 'passport.jpg',
    reading: { mrzLines: [...mrzLines], qualityProblems: [] },
  },
];

const investigate = (
  decisionModel: DecisionModelAdapter,
  extra: {
    onList?: string;
    documents?: CaseInvestigationInput['documents'];
    person?: Partial<NonNullable<CaseInvestigationInput['person']>>;
  } = {},
) =>
  runCaseInvestigation(
    {
      caseId: 'case_models',
      tenantId: 'org_models',
      subjectType: 'person',
      person: {
        fullName: 'Anna Maria Eriksson',
        dateOfBirth: '1974-08-12',
        nationality: 'UTO',
        ...extra.person,
      },
      documents: extra.documents ?? [],
      policy: {
        ...DEFAULT_KYC_POLICY,
        requiredChecks: extra.documents
          ? ['id_document', 'sanctions_pep', 'adverse_media']
          : ['sanctions_pep', 'adverse_media'],
        autoApprove: { enabled: true, maxRiskLevel: 'medium', trustBuiltInLiveness: true },
      },
      workflow: mediaOnly,
    },
    adaptersWith(decisionModel, extra.onList),
  );

const offline = async (): Promise<Response> => {
  throw new Error('offline');
};

const notFound = async (): Promise<Response> => new Response('<h1>Not found</h1>', { status: 404 });
const noText = async (): Promise<Response> => new Response('<div> </div>');

/** A business case whose website is read through the adapters' fetch, unless its text is given. */
const kestrelmoor = (websiteHtmlOverride?: string): CaseInvestigationInput => ({
  caseId: 'case_models_kyb',
  tenantId: 'org_models',
  subjectType: 'business',
  business: {
    legalName: 'Kestrelmoor Trading Ltd',
    registrationNumber: '99481736',
    jurisdiction: 'GB',
    website: 'https://kestrelmoor.example.com',
    declaredActivity: 'Wholesale logistics and industrial equipment distribution',
  },
  ...(websiteHtmlOverride ? { websiteHtmlOverride } : {}),
  documents: [],
  policy: DEFAULT_KYB_POLICY,
  workflow: STARTER_KYB_WORKFLOW,
});

/** The activity check when a wary model reads the website so, beside a calm one, and how the page reads the wary one. */
const activityJudgedBy = async (wary: { matches: number; prohibited: number }) => {
  const output = await runCaseInvestigation(
    kestrelmoor('Kestrelmoor Trading Ltd distributes industrial equipment across Europe.'),
    {
      ...adaptersWith(
        new ConsensusDecisionAdapter([
          fakeJudge('wary', { activity: wary }),
          fakeJudge('calm', { activity: { matches: 0.95, prohibited: 0 } }),
        ]),
      ),
      registries: [new FixtureRegistryAdapter()],
    },
  );
  const check = output.checks.find((c) => c.kind === 'business_activity');
  const answers = activityAnswers(check?.data['activity']);
  return { status: check?.status, wary: answers[0]?.finding };
};

const mediaCheck = (output: Awaited<ReturnType<typeof investigate>>) =>
  output.checks.find((c) => c.kind === 'adverse_media');

describe('several decision models on one case', () => {
  it('approves automatically when every model finds the article irrelevant', async () => {
    const output = await investigate(
      new ConsensusDecisionAdapter([mediaJudge('a', 0.1), mediaJudge('b', 0.2)]),
    );
    expect(mediaCheck(output)?.status).toBe('passed');
    expect(output.eligibleForAutoApprove).toBe(true);
  });

  it('sends the case to a person when one model finds it relevant, and keeps what each said', async () => {
    const output = await investigate(
      new ConsensusDecisionAdapter([mediaJudge('a', 0.1), mediaJudge('b', 0.9)]),
    );
    const check = mediaCheck(output);
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toEqual(['ADVERSE_MEDIA_FOUND']);
    expect(output.eligibleForAutoApprove).toBe(false);
    const data = check?.data as { relevant: Array<{ votes: unknown }> } | undefined;
    const [flagged] = data?.relevant ?? [];
    expect(flagged?.votes).toEqual([
      { modelId: 'a', probability: 0.1, severity: 'none' },
      { modelId: 'b', probability: 0.9, severity: 'moderate' },
    ]);
    // The case page reads the model that flagged it as the one that counted.
    const [article] = adverseArticleAnswers(check?.data);
    expect(article?.answers.map((a) => [a.modelId, a.finding, a.cautious])).toEqual([
      ['a', 'not_adverse', false],
      ['b', 'adverse', true],
    ]);
  });

  it('decides a document on the line the case page reads each model against', async () => {
    const line = JUDGMENT_LINES.documentTamperRisk;
    const asXxa = { documents: passport(NON_SPECIMEN_MRZ), person: { nationality: 'XXA' } };
    const judgedBy = async (wary: number, calm: number) => {
      const output = await investigate(
        new ConsensusDecisionAdapter([
          fakeJudge('wary', { tamperRisk: wary }),
          fakeJudge('calm', { tamperRisk: calm }),
        ]),
        asXxa,
      );
      const check = output.checks.find((c) => c.kind === 'id_document');
      const answers = documentAnswers(check?.data['judgment']);
      return { status: check?.status, findings: answers.map((a) => [a.modelId, a.finding]) };
    };

    expect(await judgedBy(line, 0.05)).toEqual({
      status: 'review',
      findings: [
        ['wary', 'altered'],
        ['calm', 'not_altered'],
      ],
    });
    expect(await judgedBy(line - 0.01, 0.05)).toEqual({
      status: 'passed',
      findings: [
        ['wary', 'not_altered'],
        ['calm', 'not_altered'],
      ],
    });
  });

  it('decides the business activity on the lines the case page reads each model against', async () => {
    const { activityMatch, activityProhibited } = JUDGMENT_LINES;
    expect(await activityJudgedBy({ matches: activityMatch, prohibited: activityProhibited - 0.01 })).toEqual(
      {
        status: 'passed',
        wary: 'activity_match',
      },
    );
    expect(await activityJudgedBy({ matches: activityMatch - 0.01, prohibited: 0 })).toEqual({
      status: 'review',
      wary: 'activity_mismatch',
    });
    expect(await activityJudgedBy({ matches: 0.95, prohibited: activityProhibited })).toEqual({
      status: 'review',
      wary: 'prohibited',
    });
  });

  it('sends the check to a person when a model does not answer, and finishes the investigation', async () => {
    const output = await investigate(
      new ConsensusDecisionAdapter([mediaJudge('a', 0.1), mediaJudge('b', new Error('timeout'))]),
    );
    const check = mediaCheck(output);
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toEqual(['DECISION_MODEL_UNAVAILABLE']);
    expect(check?.data).toMatchObject({ unjudged: [{ title: ARTICLE.title, url: ARTICLE.url }] });
    expect(output.eligibleForAutoApprove).toBe(false);
    expectEveryNonPassCoded(output.checks);
  });

  it('leaves a possible screening match unjudged, and says so, when the model does not answer', async () => {
    const output = await investigate(fakeJudge('alone', { screening: new Error('timeout') }), {
      onList: 'Anna Maria Eriksson',
    });
    const check = output.checks.find((c) => c.kind === 'sanctions_pep');
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toEqual(['POSSIBLE_SANCTIONS_MATCH', 'DECISION_MODEL_UNAVAILABLE']);
    const [match] = output.screeningMatches;
    expect(match?.jevFalsePositiveProb).toBeUndefined();
    expect(match?.details).toMatchObject({ judgmentUnavailable: { ok: false } });
  });

  it('passes a sound document when the model answers, and sends it to a person naming the model when not', async () => {
    const asXxa = { documents: passport(NON_SPECIMEN_MRZ), person: { nationality: 'XXA' } };
    const answered = await investigate(fakeJudge('judge:local', {}), asXxa);
    expect(answered.checks.find((c) => c.kind === 'id_document')).toMatchObject({
      status: 'passed',
      reasonCodes: [],
    });

    const failed = await investigate(fakeJudge('judge:local', { document: new Error('timeout') }), asXxa);
    const check = failed.checks.find((c) => c.kind === 'id_document');
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toEqual(['DECISION_MODEL_UNAVAILABLE']);
    expect(check?.warnings).toEqual([
      'Decision model judge:local did not answer. Make this judgment yourself.',
    ]);
    expect(failed.eligibleForAutoApprove).toBe(false);
  });

  it('tells the document question which fields differ, never their values or the document number', async () => {
    const sent: string[] = [];
    await investigate(fakeJudge('alone', { onDocument: (input) => sent.push(JSON.stringify(input)) }), {
      documents: passport(NON_SPECIMEN_MRZ),
      person: { nationality: 'XXA', dateOfBirth: '1980-01-02' },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('dateOfBirth differs from the application');
    expect(sent[0]).toContain('document number read');
    for (const value of ['1980-01-02', '1974-08-12', '740812', 'L898902C3'])
      expect(sent[0]).not.toContain(value);
  });

  it('asks a model that failed once no more questions in the same investigation', async () => {
    let asked = 0;
    const flaky = fakeJudge('judge:flaky', { media: new Error('timeout') });
    const counting: DecisionModelAdapter = {
      ...flaky,
      judgeAdverseMedia: (input) => {
        asked += 1;
        return flaky.judgeAdverseMedia(input);
      },
    };
    const output = await runCaseInvestigation(
      {
        caseId: 'case_models_twice',
        tenantId: 'org_models',
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        documents: [],
        policy: { ...DEFAULT_KYC_POLICY, requiredChecks: ['sanctions_pep', 'adverse_media'] },
        workflow: mediaOnly,
      },
      {
        ...adaptersWith(counting),
        media: new FixtureMediaAdapter({
          'anna maria eriksson': [ARTICLE, { ...ARTICLE, url: 'https://news.example.com/2' }],
        }),
      },
    );
    expect(asked).toBe(1);
    expect(mediaCheck(output)?.data).toMatchObject({
      unjudged: [{ url: ARTICLE.url }, { url: 'https://news.example.com/2' }],
    });
  });

  it('does the same for a single model that fails', async () => {
    const output = await investigate(mediaJudge('alone', new Error('timeout')));
    expect(mediaCheck(output)?.reasonCodes).toEqual(['DECISION_MODEL_UNAVAILABLE']);
    expect(output.eligibleForAutoApprove).toBe(false);
  });

  it('sends the activity check to a person, asking no model, when the website could not be read', async () => {
    const sure = fakeJudge('sure', { activity: { matches: 0.95, prohibited: 0 } });
    for (const fetchImpl of [offline, notFound, noText]) {
      const output = await runCaseInvestigation(kestrelmoor(), {
        ...adaptersWith(sure),
        registries: [new FixtureRegistryAdapter()],
        fetchImpl,
      });
      expect(output.checks.find((c) => c.kind === 'business_activity')).toMatchObject({
        status: 'review',
        reasonCodes: ['WEBSITE_NOT_RETRIEVED'],
        data: {},
      });
    }
  });

  it('sends the business activity check to a person when the model does not answer', async () => {
    const output = await runCaseInvestigation(
      kestrelmoor(
        'Kestrelmoor Trading Ltd provides wholesale logistics and industrial equipment distribution.',
      ),
      {
        ...adaptersWith(fakeJudge('alone', { activity: new Error('timeout') })),
        registries: [new FixtureRegistryAdapter()],
      },
    );
    const check = output.checks.find((c) => c.kind === 'business_activity');
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toEqual(['DECISION_MODEL_UNAVAILABLE']);
    expect(output.checks.find((c) => c.kind === 'company_registry')?.status).toBe('passed');
    expect(output.eligibleForAutoApprove).toBe(false);
  });
});
