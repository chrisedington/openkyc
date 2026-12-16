import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  FixtureMediaAdapter,
  LocalSanctionsAdapter,
  type AdverseMediaJudgment,
  type DecisionModelAdapter,
} from '@openkyc/adapters';
import {
  DEFAULT_KYC_POLICY,
  ICAO_SPECIMEN_MRZ_TD3,
  STARTER_KYC_WORKFLOW,
  type WorkflowDefinition,
} from '@openkyc/core';
import { runCaseInvestigation, type AgentAdapters, type CaseInvestigationInput } from '../src/index.ts';

// Decision models with fixed answers, and a person's case for them to judge, shared by the tests of
// how models decide checks and of what a policy asks of them.

export const ARTICLE = {
  title: 'Local firm opens new office',
  url: 'https://news.example.com/office',
  domain: 'news.example.com',
  snippet: 'Anna Maria Eriksson cut the ribbon.',
};

export interface FakeJudge {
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
export function fakeJudge(id: string, fake: FakeJudge): DecisionModelAdapter {
  const rules = new DeterministicDecisionAdapter();
  return {
    descriptor: { ...rules.descriptor, id },
    judgingModels: 1,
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

export const mediaJudge = (id: string, relevance: number | Error) => fakeJudge(id, { media: relevance });

export const listed = (primaryName: string) => ({
  id: `entry_${primaryName.length}`,
  sourceList: 'Utopia list',
  category: 'sanctions' as const,
  entityType: 'person' as const,
  primaryName,
  aliases: [],
  programs: ['TEST'],
});

// By default a loaded list with no one like the applicant on it, so screening runs and finds nothing.
export const adaptersWith = (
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
export const mediaOnly: WorkflowDefinition = {
  ...STARTER_KYC_WORKFLOW,
  steps: STARTER_KYC_WORKFLOW.steps.map((s) => ({
    ...s,
    enabled: s.kind === 'sanctions_screening' || s.kind === 'adverse_media',
  })),
  branches: [],
};

// The ICAO specimen with XXA (an ICAO code for no country) in place of Utopia, so it is read as a real
// document rather than a specimen. Nationality is outside every check digit, which stay valid.
export const NON_SPECIMEN_MRZ = ICAO_SPECIMEN_MRZ_TD3.map((line) => line.replace('UTO', 'XXA'));

export const passport = (mrzLines: readonly string[]): CaseInvestigationInput['documents'] => [
  {
    id: 'doc_passport',
    kind: 'id_document',
    filename: 'passport.jpg',
    reading: { mrzLines: [...mrzLines], qualityProblems: [] },
  },
];

export const investigate = (
  decisionModel: DecisionModelAdapter,
  extra: {
    onList?: string;
    documents?: CaseInvestigationInput['documents'];
    person?: Partial<NonNullable<CaseInvestigationInput['person']>>;
    /** Whether the policy approves on its own only when two or more models judge. */
    requireConsensus?: boolean;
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
        autoApprove: {
          enabled: true,
          maxRiskLevel: 'medium',
          trustBuiltInLiveness: true,
          trustAddressProof: false,
          requireConsensus: extra.requireConsensus ?? false,
        },
      },
      workflow: mediaOnly,
    },
    adaptersWith(decisionModel, extra.onList),
  );
