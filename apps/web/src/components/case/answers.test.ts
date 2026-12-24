import { describe, expect, it } from 'vitest';
import { formatDay } from '../../lib/time.ts';
import { answerText, NOT_ANSWERED } from './answers.ts';

const choice = {
  type: 'single_choice' as const,
  options: [
    { value: 'under_100k', label: 'Under 100,000', riskPoints: 0 },
    { value: 'over_1m', label: 'Over 1 million', riskPoints: 20 },
  ],
};

describe('answerText', () => {
  it('shows a choice by its label, not its stored value', () => {
    expect(answerText(choice, 'over_1m')).toBe('Over 1 million');
  });

  it('shows each chosen option of several by its label', () => {
    expect(answerText({ ...choice, type: 'multi_choice' }, ['under_100k', 'over_1m'])).toBe(
      'Under 100,000, Over 1 million',
    );
  });

  it('keeps the stored value of an option the template no longer has', () => {
    expect(answerText(choice, 'between')).toBe('between');
  });

  it('says a blank answer was not answered', () => {
    for (const blank of [null, undefined, '', []]) {
      expect(answerText({ type: 'short_text' }, blank)).toBe(NOT_ANSWERED);
    }
  });

  it('reads yes and no, numbers and dates', () => {
    expect(answerText({ type: 'boolean' }, false)).toBe('No');
    expect(answerText({ type: 'number' }, 0)).toBe('0');
    expect(answerText({ type: 'number' }, 250000)).toBe('250,000');
    expect(answerText({ type: 'date' }, '2026-03-01')).toBe(formatDay('2026-03-01'));
    expect(answerText({ type: 'date' }, 'last spring')).toBe('last spring');
  });
});
