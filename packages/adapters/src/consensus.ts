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

/** One or more members did not answer. No judgment is made from the others alone. */
export class ConsensusIncompleteError extends Error {
  constructor(readonly failedModelIds: string[]) {
    super(`Decision model(s) ${failedModelIds.join(', ')} did not answer, so no judgment was made.`);
    this.name = 'ConsensusIncompleteError';
  }
}

/**
 * Asks every configured decision model the same question at once and keeps the most cautious
 * answer, with each model's own answer beside it. If any model fails, the judgment fails: the
 * investigation is retried and, past its time limit, the case goes to a person marked incomplete,
 * as when a single model fails.
 */
export class ConsensusDecisionAdapter implements DecisionModelAdapter {
  readonly descriptor: AdapterDescriptor;
  private readonly members: readonly DecisionModelAdapter[];

  constructor(members: readonly DecisionModelAdapter[]) {
    if (members.length < 2) throw new Error('A consensus needs at least two decision models.');
    const ids = members.map((m) => m.descriptor.id);
    if (new Set(ids).size !== ids.length) throw new Error('Each decision model can take part once.');
    this.members = members;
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
    const failed = this.members
      .filter((_, i) => settled[i]?.status === 'rejected')
      .map((m) => m.descriptor.id);
    if (failed.length > 0) throw new ConsensusIncompleteError(failed);
    return settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  }
}
