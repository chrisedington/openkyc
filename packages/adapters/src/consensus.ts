import type {
  ActivityJudgment,
  AdapterDescriptor,
  AdverseMediaJudgment,
  DecisionModelAdapter,
  DocumentJudgment,
  ScreeningJudgment,
} from './contracts.ts';

// Ordered from least to most cautious: a later value sends more to a person.
const MATCH_STRENGTH = ['weak', 'possible', 'strong'] as const;
const DOCUMENT_QUALITY = ['clear', 'usable', 'blurry', 'suspicious'] as const;
const SEVERITY = ['none', 'low', 'moderate', 'severe'] as const;

function mostCautious<T extends string>(order: readonly T[], values: readonly T[]): T {
  return values.reduce((worst, value) => (order.indexOf(value) > order.indexOf(worst) ? value : worst));
}

const max = (values: number[]) => Math.max(...values);
const min = (values: number[]) => Math.min(...values);

/*
 * Each combiner keeps, field by field, the answer that sends more to a person. The thresholds that
 * read these fields route a case to review when a value crosses them, so if any one model's answer
 * would send a case to review, the combined answer does too: models never outvote a concern.
 */

export function combineScreening(votes: ScreeningJudgment[], modelId: string): ScreeningJudgment {
  const sameEntity = max(votes.map((v) => v.sameEntityProbability));
  return {
    sameEntityProbability: sameEntity,
    falsePositiveProbability: min(votes.map((v) => v.falsePositiveProbability)),
    matchStrength: mostCautious(
      MATCH_STRENGTH,
      votes.map((v) => v.matchStrength),
    ),
    modelId,
    probabilities: { sameEntity },
    votes,
  };
}

export function combineDocument(votes: DocumentJudgment[], modelId: string): DocumentJudgment {
  return {
    legibleProbability: min(votes.map((v) => v.legibleProbability)),
    tamperRiskProbability: max(votes.map((v) => v.tamperRiskProbability)),
    consistentProbability: min(votes.map((v) => v.consistentProbability)),
    documentQuality: mostCautious(
      DOCUMENT_QUALITY,
      votes.map((v) => v.documentQuality),
    ),
    modelId,
    votes,
  };
}

export function combineActivity(votes: ActivityJudgment[], modelId: string): ActivityJudgment {
  // The category describes the site rather than gating anything; it comes from the most wary model.
  const wariest = votes.reduce((a, b) => (b.prohibitedRiskProbability > a.prohibitedRiskProbability ? b : a));
  return {
    matchesDeclaredActivityProbability: min(votes.map((v) => v.matchesDeclaredActivityProbability)),
    prohibitedRiskProbability: max(votes.map((v) => v.prohibitedRiskProbability)),
    industryCategory: wariest.industryCategory,
    modelId,
    votes,
  };
}

export function combineMedia(votes: AdverseMediaJudgment[], modelId: string): AdverseMediaJudgment {
  return {
    relevantFinancialCrimeProbability: max(votes.map((v) => v.relevantFinancialCrimeProbability)),
    severity: mostCautious(
      SEVERITY,
      votes.map((v) => v.severity),
    ),
    modelId,
    votes,
  };
}

/**
 * What can be said about a model's failure without its message, which can quote what the model was
 * sent or answered: the error's class and any HTTP status.
 */
export interface JudgmentFailure {
  modelId: string;
  kind: string;
  status?: number;
  /** Why a model set to judge cannot be asked at all, such as a missing API key. */
  notSetUp?: string;
}

export function describeFailure(modelId: string, error: unknown): JudgmentFailure {
  if (error instanceof DecisionModelUnavailableError)
    return error.failures[0] ?? { modelId, kind: error.name };
  const kind = error instanceof Error ? error.name : 'unknown';
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === 'number' ? { modelId, kind, status } : { modelId, kind };
}

/** One or more decision models did not answer, so no judgment was made from the others alone. */
export class DecisionModelUnavailableError extends Error {
  constructor(readonly failures: JudgmentFailure[]) {
    super(`Decision model(s) ${failures.map((f) => f.modelId).join(', ')} did not answer.`);
    this.name = 'DecisionModelUnavailableError';
  }

  get modelIds(): string[] {
    return this.failures.map((f) => f.modelId);
  }
}

/**
 * Stands in for a decision model that is set to judge but cannot be asked, such as a provider with
 * no API key. Every question fails, so the checks that need it go to a person instead of the model
 * being left out without anyone knowing.
 */
export class UnavailableDecisionAdapter implements DecisionModelAdapter {
  readonly descriptor: AdapterDescriptor;
  /**
   * Set to judge but cannot be asked, so it counts as no model: it must not make up the number a
   * policy asks for, or a case with nothing to judge could be approved on the strength of it.
   */
  readonly judgingModels = 0;

  constructor(
    id: string,
    private readonly why: string,
  ) {
    this.descriptor = {
      id,
      family: 'decision_model',
      name: id,
      description: `Set to judge, but ${why}.`,
      costTier: 'free',
      requiresCredentials: false,
    };
  }

  private fail(): Promise<never> {
    return Promise.reject(
      new DecisionModelUnavailableError([
        { modelId: this.descriptor.id, kind: 'NotSetUp', notSetUp: this.why },
      ]),
    );
  }

  judgeScreeningMatch = () => this.fail();
  judgeDocumentQuality = () => this.fail();
  judgeBusinessActivity = () => this.fail();
  judgeAdverseMedia = () => this.fail();
}

/**
 * Asks every configured decision model the same question at once and keeps the most cautious
 * answer, with each model's own answer beside it. If any model fails, no judgment is made: the
 * check that asked goes to a person with DECISION_MODEL_UNAVAILABLE.
 */
export class ConsensusDecisionAdapter implements DecisionModelAdapter {
  readonly descriptor: AdapterDescriptor;
  readonly judgingModels: number;
  private readonly members: readonly DecisionModelAdapter[];

  constructor(members: readonly DecisionModelAdapter[]) {
    if (members.length < 2) throw new Error('A consensus needs at least two decision models.');
    const ids = members.map((m) => m.descriptor.id);
    if (new Set(ids).size !== ids.length) throw new Error('Each decision model can take part once.');
    this.members = members;
    this.judgingModels = members.reduce((n, m) => n + m.judgingModels, 0);
    this.descriptor = {
      id: `consensus(${ids.join(',')})`,
      family: 'decision_model',
      name: `${members.length} decision models`,
      description: 'Asks every configured decision model and keeps the most cautious answer.',
      costTier: members.every((m) => m.descriptor.costTier === 'free') ? 'free' : 'low_cost',
      requiresCredentials: members.some((m) => m.descriptor.requiresCredentials),
    };
  }

  get memberIds(): string[] {
    return this.members.map((m) => m.descriptor.id);
  }

  async judgeScreeningMatch(input: Parameters<DecisionModelAdapter['judgeScreeningMatch']>[0]) {
    return combineScreening(await this.askAll((m) => m.judgeScreeningMatch(input)), this.descriptor.id);
  }

  async judgeDocumentQuality(input: Parameters<DecisionModelAdapter['judgeDocumentQuality']>[0]) {
    return combineDocument(await this.askAll((m) => m.judgeDocumentQuality(input)), this.descriptor.id);
  }

  async judgeBusinessActivity(input: Parameters<DecisionModelAdapter['judgeBusinessActivity']>[0]) {
    return combineActivity(await this.askAll((m) => m.judgeBusinessActivity(input)), this.descriptor.id);
  }

  async judgeAdverseMedia(input: Parameters<DecisionModelAdapter['judgeAdverseMedia']>[0]) {
    return combineMedia(await this.askAll((m) => m.judgeAdverseMedia(input)), this.descriptor.id);
  }

  private async askAll<T>(ask: (member: DecisionModelAdapter) => Promise<T>): Promise<T[]> {
    const settled = await Promise.allSettled(this.members.map(ask));
    const failures = settled.flatMap((s, i) =>
      s.status === 'rejected' ? [describeFailure(this.members[i]?.descriptor.id ?? 'unknown', s.reason)] : [],
    );
    if (failures.length > 0) throw new DecisionModelUnavailableError(failures);
    return settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  }
}
