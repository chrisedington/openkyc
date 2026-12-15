import { z } from 'zod';

/**
 * Where a decision model's answer becomes a finding. The specialists decide with these lines, and the
 * case page reads each judging model's own answer against the same ones, so models agree when their
 * answers lead to the same finding.
 */
export const JUDGMENT_LINES = {
  /** At or above, the document may be altered, and the check goes to a person. */
  documentTamperRisk: 0.6,
  /** At or above, the website matches the activity the business declared. */
  activityMatch: 0.55,
  /** At or above, the business may be in a prohibited activity. */
  activityProhibited: 0.5,
  /** At or above, an article is adverse media about the subject. */
  mediaRelevant: 0.55,
  /** At or above, a possible match may be the same person. Every possible match goes to a person either way. */
  screeningSamePerson: 0.5,
} as const;

export type JudgmentFinding =
  | 'same_person'
  | 'not_same_person'
  | 'altered'
  | 'not_altered'
  | 'prohibited'
  | 'activity_mismatch'
  | 'activity_match'
  | 'adverse'
  | 'not_adverse';

/** One judging model's answer, read against the line its specialist uses. */
export interface ModelAnswer {
  modelId: string;
  finding: JudgmentFinding;
  /** The finding sends the item to a person. Combined, the most cautious answer counts. */
  cautious: boolean;
  /** The probability the finding was read from, between 0 and 1. */
  probability: number;
}

const probability = z.number().min(0).max(1);
const modelId = z.string().min(1);

/**
 * Reads the answers kept with a judgment. Only a judgment several models made keeps them; anything
 * else, older checks included, reads as none.
 */
function answersOf<T>(vote: z.ZodType<T>, read: (vote: T) => Omit<ModelAnswer, 'modelId'>) {
  const Judgment = z.object({ votes: z.array(z.object({ modelId }).and(vote)).min(2) });
  return (judgment: unknown): ModelAnswer[] => {
    const parsed = Judgment.safeParse(judgment);
    return parsed.success ? parsed.data.votes.map((v) => ({ modelId: v.modelId, ...read(v) })) : [];
  };
}

export const screeningAnswers = answersOf(z.object({ sameEntityProbability: probability }), (v) => {
  const same = v.sameEntityProbability >= JUDGMENT_LINES.screeningSamePerson;
  return {
    finding: same ? 'same_person' : 'not_same_person',
    cautious: same,
    probability: v.sameEntityProbability,
  };
});

export const documentAnswers = answersOf(z.object({ tamperRiskProbability: probability }), (v) => {
  const altered = v.tamperRiskProbability >= JUDGMENT_LINES.documentTamperRisk;
  return {
    finding: altered ? 'altered' : 'not_altered',
    cautious: altered,
    probability: v.tamperRiskProbability,
  };
});

export const activityAnswers = answersOf(
  z.object({ matchesDeclaredActivityProbability: probability, prohibitedRiskProbability: probability }),
  (v) => {
    if (v.prohibitedRiskProbability >= JUDGMENT_LINES.activityProhibited) {
      return { finding: 'prohibited', cautious: true, probability: v.prohibitedRiskProbability };
    }
    const matches = v.matchesDeclaredActivityProbability >= JUDGMENT_LINES.activityMatch;
    return {
      finding: matches ? 'activity_match' : 'activity_mismatch',
      cautious: !matches,
      probability: v.matchesDeclaredActivityProbability,
    };
  },
);

/** An adverse media check keeps each flagged article's answers in short form. */
const mediaAnswers = answersOf(z.object({ probability }), (v) => {
  const adverse = v.probability >= JUDGMENT_LINES.mediaRelevant;
  return { finding: adverse ? 'adverse' : 'not_adverse', cautious: adverse, probability: v.probability };
});

const FlaggedArticles = z.object({
  relevant: z.array(z.object({ title: z.string(), url: z.string(), votes: z.unknown().optional() })),
});

/** The flagged articles of an adverse media check that several models judged, with their answers. */
export function adverseArticleAnswers(
  data: unknown,
): Array<{ title: string; url: string; answers: ModelAnswer[] }> {
  const parsed = FlaggedArticles.safeParse(data);
  if (!parsed.success) return [];
  return parsed.data.relevant
    .map((article) => ({ title: article.title, url: article.url, answers: mediaAnswers(article) }))
    .filter((article) => article.answers.length > 0);
}

/** Every model reached the same finding. */
export const modelsAgree = (answers: ModelAnswer[]): boolean =>
  new Set(answers.map((a) => a.finding)).size <= 1;
