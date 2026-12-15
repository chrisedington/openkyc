import { describe, expect, it } from 'vitest';
import {
  activityAnswers,
  adverseArticleAnswers,
  documentAnswers,
  JUDGMENT_LINES,
  modelsAgree,
  screeningAnswers,
} from '../src/judgments.ts';

const wary = 'ollama:judge-wary';
const calm = 'ollama:judge-calm';

describe('what each judging model answered', () => {
  it('reads a screening match as the same person from the line up', () => {
    const answers = screeningAnswers({
      sameEntityProbability: 0.8,
      votes: [
        { modelId: wary, sameEntityProbability: JUDGMENT_LINES.screeningSamePerson },
        { modelId: calm, sameEntityProbability: 0.2 },
      ],
    });
    expect(answers).toEqual([
      { modelId: wary, finding: 'same_person', cautious: true, probability: 0.5 },
      { modelId: calm, finding: 'not_same_person', cautious: false, probability: 0.2 },
    ]);
    expect(modelsAgree(answers)).toBe(false);
  });

  it('reads a document as altered at the line the specialist decides on', () => {
    const answers = documentAnswers({
      votes: [
        { modelId: wary, tamperRiskProbability: JUDGMENT_LINES.documentTamperRisk },
        { modelId: calm, tamperRiskProbability: JUDGMENT_LINES.documentTamperRisk - 0.01 },
      ],
    });
    expect(answers.map((a) => [a.finding, a.cautious])).toEqual([
      ['altered', true],
      ['not_altered', false],
    ]);
  });

  it('reads a possibly prohibited activity before whether it matches', () => {
    const answers = activityAnswers({
      votes: [
        { modelId: wary, matchesDeclaredActivityProbability: 0.9, prohibitedRiskProbability: 0.7 },
        { modelId: calm, matchesDeclaredActivityProbability: 0.3, prohibitedRiskProbability: 0.1 },
        { modelId: 'ollama:third', matchesDeclaredActivityProbability: 0.9, prohibitedRiskProbability: 0.1 },
      ],
    });
    expect(answers.map((a) => [a.finding, a.cautious, a.probability])).toEqual([
      ['prohibited', true, 0.7],
      ['activity_mismatch', true, 0.3],
      ['activity_match', false, 0.9],
    ]);
  });

  it('says models agree only when they reach the same finding', () => {
    const answers = documentAnswers({
      votes: [
        { modelId: wary, tamperRiskProbability: 0.3 },
        { modelId: calm, tamperRiskProbability: 0.05 },
      ],
    });
    expect(modelsAgree(answers)).toBe(true);
  });

  it('reads the flagged articles of an adverse media check that several models judged', () => {
    const data = {
      articlesChecked: 3,
      relevant: [
        {
          title: 'Fictional fraud inquiry',
          url: 'https://news.example/a',
          probability: 0.8,
          severity: 'moderate',
          votes: [
            { modelId: wary, probability: 0.8, severity: 'moderate' },
            { modelId: calm, probability: 0.2, severity: 'none' },
          ],
        },
        { title: 'Judged by one model', url: 'https://news.example/b', probability: 0.9, severity: 'low' },
      ],
      unjudged: [],
    };
    expect(adverseArticleAnswers(data)).toEqual([
      {
        title: 'Fictional fraud inquiry',
        url: 'https://news.example/a',
        answers: [
          { modelId: wary, finding: 'adverse', cautious: true, probability: 0.8 },
          { modelId: calm, finding: 'not_adverse', cautious: false, probability: 0.2 },
        ],
      },
    ]);
  });

  it('reads nothing from a judgment one model made, an old check, or a damaged one', () => {
    expect(documentAnswers({ tamperRiskProbability: 0.2, modelId: wary })).toEqual([]);
    expect(documentAnswers({ votes: [{ modelId: wary, tamperRiskProbability: 0.2 }] })).toEqual([]);
    expect(documentAnswers(undefined)).toEqual([]);
    expect(screeningAnswers({ votes: [{ modelId: wary }, { modelId: calm }] })).toEqual([]);
    expect(activityAnswers({ votes: 'not a list' })).toEqual([]);
    expect(adverseArticleAnswers({ articlesChecked: 0 })).toEqual([]);
  });
});
