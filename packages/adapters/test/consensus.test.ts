import { describe, expect, it } from 'vitest';
import {
  ConsensusDecisionAdapter,
  DecisionModelUnavailableError,
  UnavailableDecisionAdapter,
  describeFailure,
  combineActivity,
  combineDocument,
  combineMedia,
  combineScreening,
  type ActivityJudgment,
  type AdverseMediaJudgment,
  type DecisionModelAdapter,
  type DocumentJudgment,
  type ScreeningJudgment,
} from '../src/index.ts';

// A decision model with fixed answers, or one that fails.
interface Answers {
  screening: ScreeningJudgment;
  document: DocumentJudgment;
  activity: ActivityJudgment;
  media: AdverseMediaJudgment;
}

function member(id: string, answers: Answers | Error): DecisionModelAdapter & { asked: number } {
  const answer = async <K extends keyof Answers>(key: K): Promise<Answers[K]> => {
    adapter.asked += 1;
    if (answers instanceof Error) throw answers;
    return answers[key];
  };
  const adapter = {
    asked: 0,
    judgingModels: 1,
    descriptor: {
      id,
      family: 'decision_model' as const,
      name: id,
      description: 'Test member',
      costTier: 'free' as const,
      requiresCredentials: false,
    },
    judgeScreeningMatch: () => answer('screening'),
    judgeDocumentQuality: () => answer('document'),
    judgeBusinessActivity: () => answer('activity'),
    judgeAdverseMedia: () => answer('media'),
  };
  return adapter;
}

// A fixed sequence of numbers in [0, 1), so the property check runs the same every time.
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)] as T;
}

function randomAnswers(random: () => number, modelId: string): Answers {
  const sameEntity = random();
  return {
    screening: {
      sameEntityProbability: sameEntity,
      falsePositiveProbability: 1 - sameEntity,
      matchStrength: pick(random, ['weak', 'possible', 'strong'] as const),
      modelId,
      probabilities: { sameEntity },
    },
    document: {
      legibleProbability: random(),
      tamperRiskProbability: random(),
      consistentProbability: random(),
      documentQuality: pick(random, ['clear', 'usable', 'blurry', 'suspicious'] as const),
      modelId,
    },
    activity: {
      matchesDeclaredActivityProbability: random(),
      prohibitedRiskProbability: random(),
      industryCategory: pick(random, ['software_saas', 'financial_services', 'other_unclear']),
      modelId,
    },
    media: {
      relevantFinancialCrimeProbability: random(),
      severity: pick(random, ['none', 'low', 'moderate', 'severe'] as const),
      modelId,
    },
  };
}

const ORDER = {
  matchStrength: ['weak', 'possible', 'strong'],
  documentQuality: ['clear', 'usable', 'blurry', 'suspicious'],
  severity: ['none', 'low', 'moderate', 'severe'],
} as const;

const rank = (order: readonly string[], value: string) => order.indexOf(value);

describe('decision model consensus', () => {
  it('is never less cautious than any one model, on every field a check reads', () => {
    const random = seeded(20261215);
    for (let round = 0; round < 500; round += 1) {
      const size = 2 + Math.floor(random() * 3);
      const votes = Array.from({ length: size }, (_, i) => randomAnswers(random, `m${i}`));

      const screening = combineScreening(
        votes.map((v) => v.screening),
        'c',
      );
      const document = combineDocument(
        votes.map((v) => v.document),
        'c',
      );
      const activity = combineActivity(
        votes.map((v) => v.activity),
        'c',
      );
      const media = combineMedia(
        votes.map((v) => v.media),
        'c',
      );
      for (const v of votes) {
        expect(screening.sameEntityProbability).toBeGreaterThanOrEqual(v.screening.sameEntityProbability);
        expect(screening.falsePositiveProbability).toBeLessThanOrEqual(v.screening.falsePositiveProbability);
        expect(rank(ORDER.matchStrength, screening.matchStrength)).toBeGreaterThanOrEqual(
          rank(ORDER.matchStrength, v.screening.matchStrength),
        );
        expect(document.tamperRiskProbability).toBeGreaterThanOrEqual(v.document.tamperRiskProbability);
        expect(document.legibleProbability).toBeLessThanOrEqual(v.document.legibleProbability);
        expect(document.consistentProbability).toBeLessThanOrEqual(v.document.consistentProbability);
        expect(rank(ORDER.documentQuality, document.documentQuality)).toBeGreaterThanOrEqual(
          rank(ORDER.documentQuality, v.document.documentQuality),
        );
        expect(activity.matchesDeclaredActivityProbability).toBeLessThanOrEqual(
          v.activity.matchesDeclaredActivityProbability,
        );
        expect(activity.prohibitedRiskProbability).toBeGreaterThanOrEqual(
          v.activity.prohibitedRiskProbability,
        );
        expect(media.relevantFinancialCrimeProbability).toBeGreaterThanOrEqual(
          v.media.relevantFinancialCrimeProbability,
        );
        expect(rank(ORDER.severity, media.severity)).toBeGreaterThanOrEqual(
          rank(ORDER.severity, v.media.severity),
        );
      }
    }
  });

  it('asks every model, keeps each answer beside the combined one, and names itself', async () => {
    const random = seeded(7);
    const a = member('judge:a', randomAnswers(random, 'a'));
    const b = member('judge:b', randomAnswers(random, 'b'));
    const consensus = new ConsensusDecisionAdapter([a, b]);

    const media = await consensus.judgeAdverseMedia({
      subjectName: 'Anna Eriksson',
      articleTitle: 't',
      articleSnippet: 's',
    });
    expect(a.asked).toBe(1);
    expect(b.asked).toBe(1);
    expect(media.votes?.map((v) => v.modelId)).toEqual(['a', 'b']);
    expect(media.modelId).toBe('consensus(judge:a,judge:b)');
    expect(consensus.memberIds).toEqual(['judge:a', 'judge:b']);
  });

  it('makes no judgment when any model fails, and describes the failure without its message', async () => {
    const random = seeded(11);
    const ok = member('judge:ok', randomAnswers(random, 'ok'));
    // A model's error can quote what it was sent; only its class and status are kept.
    const quoting = Object.assign(new Error('Invalid answer for Anna Eriksson'), { statusCode: 422 });
    const down = member('judge:down', quoting);
    const consensus = new ConsensusDecisionAdapter([ok, down]);

    const error = await consensus
      .judgeScreeningMatch({
        subjectName: 'Anna Eriksson',
        matchedName: 'Anna Ericsson',
        listName: 'Utopia list',
        programs: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DecisionModelUnavailableError);
    const unavailable = error as DecisionModelUnavailableError;
    expect(unavailable.failures).toEqual([{ modelId: 'judge:down', kind: 'Error', status: 422 }]);
    expect(unavailable.message).not.toMatch(/Eriksson/);
    expect(JSON.stringify(unavailable.failures)).not.toMatch(/Eriksson/);
    expect(ok.asked).toBe(1);
  });

  it('stands a model that cannot be asked in for itself, failing every question', async () => {
    const noKey = new UnavailableDecisionAdapter('judge:openrouter:vendor/a', 'its provider has no API key');
    const random = seeded(5);
    const consensus = new ConsensusDecisionAdapter([member('judge:ok', randomAnswers(random, 'ok')), noKey]);
    const error = await consensus
      .judgeAdverseMedia({ subjectName: 'Anna Eriksson', articleTitle: 't', articleSnippet: 's' })
      .catch((e: unknown) => e);
    expect((error as DecisionModelUnavailableError).failures).toEqual([
      { modelId: 'judge:openrouter:vendor/a', kind: 'NotSetUp', notSetUp: 'its provider has no API key' },
    ]);
    expect(describeFailure('judge:x', new TypeError('boom'))).toEqual({
      modelId: 'judge:x',
      kind: 'TypeError',
    });
  });

  it('needs two different models', () => {
    const random = seeded(3);
    const one = member('judge:one', randomAnswers(random, 'one'));
    expect(() => new ConsensusDecisionAdapter([one])).toThrow(/at least two/);
    expect(() => new ConsensusDecisionAdapter([one, one])).toThrow(/once/);
  });
});
