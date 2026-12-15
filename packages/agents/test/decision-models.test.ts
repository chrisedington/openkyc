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
  ICAO_SPECIMEN_MRZ_TD3,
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
  activity?: Error;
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
      return rules.judgeDocumentQuality(input);
    },
    judgeBusinessActivity: async (input) => {
      if (fake.activity) throw fake.activity;
      return rules.judgeBusinessActivity(input);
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

const investigate = (
  decisionModel: DecisionModelAdapter,
  extra: { onList?: string; documents?: CaseInvestigationInput['documents'] } = {},
) =>
  runCaseInvestigation(
    {
      caseId: 'case_models',
      tenantId: 'org_models',
      subjectType: 'person',
      person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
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

  it('tells the document question whether a number was read, never the number, and copes with no answer', async () => {
    const sent: string[] = [];
    const output = await investigate(
      fakeJudge('alone', {
        document: new Error('timeout'),
        onDocument: (input) => sent.push(JSON.stringify(input)),
      }),
      {
        documents: [
          {
            id: 'doc_specimen',
            kind: 'id_document',
            filename: 'passport.jpg',
            reading: { mrzLines: [...ICAO_SPECIMEN_MRZ_TD3], qualityProblems: [] },
          },
        ],
      },
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('document number read');
    expect(sent[0]).not.toContain('L898902C3');
    const check = output.checks.find((c) => c.kind === 'id_document');
    expect(check?.status).toBe('review');
    expect(check?.reasonCodes).toContain('DECISION_MODEL_UNAVAILABLE');
  });

  it('does the same for a single model that fails', async () => {
    const output = await investigate(mediaJudge('alone', new Error('timeout')));
    expect(mediaCheck(output)?.reasonCodes).toEqual(['DECISION_MODEL_UNAVAILABLE']);
    expect(output.eligibleForAutoApprove).toBe(false);
  });

  it('sends the business activity check to a person when the model does not answer', async () => {
    const output = await runCaseInvestigation(
      {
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
        websiteHtmlOverride:
          'Kestrelmoor Trading Ltd provides wholesale logistics and industrial equipment distribution.',
        documents: [],
        policy: DEFAULT_KYB_POLICY,
        workflow: STARTER_KYB_WORKFLOW,
      },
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
