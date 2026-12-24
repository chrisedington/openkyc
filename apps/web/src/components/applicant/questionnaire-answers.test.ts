import { describe, expect, it } from 'vitest';
import { STARTER_KYC_QUESTIONNAIRE } from '@openkyc/core/browser';
import { answerProblems, askedAnswers, typedNumber } from './questionnaire-answers.ts';

describe('typedNumber', () => {
  it('reads a number however it is grouped', () => {
    expect(typedNumber('250000')).toBe(250000);
    expect(typedNumber('250,000')).toBe(250000);
    expect(typedNumber('1 250 000')).toBe(1250000);
    expect(typedNumber('1,5')).toBe(1.5);
    expect(typedNumber('12.50')).toBe(12.5);
  });

  it('takes nothing typed as no answer, never as zero', () => {
    expect(typedNumber('')).toBeUndefined();
    expect(typedNumber('  ')).toBeUndefined();
  });

  it('marks what is not a number, so it is pointed out', () => {
    expect(typedNumber('about 5k')).toBeNaN();
    expect(typedNumber('1e3')).toBeNaN();
  });
});

describe('askedAnswers', () => {
  it('drops the answer to a question an earlier answer has hidden again', () => {
    const answers = {
      source_of_funds: ['salary'],
      crypto_details: 'Typed while crypto was ticked',
      is_pep: false,
    };
    expect(askedAnswers(STARTER_KYC_QUESTIONNAIRE, answers)).toEqual({
      source_of_funds: ['salary'],
      is_pep: false,
    });
  });

  it('keeps it while the question is asked, and drops empty answers', () => {
    const answers = { source_of_funds: ['crypto'], crypto_details: 'Held on an exchange', pep_role: '' };
    expect(askedAnswers(STARTER_KYC_QUESTIONNAIRE, answers)).toEqual({
      source_of_funds: ['crypto'],
      crypto_details: 'Held on an exchange',
    });
  });
});

describe('answerProblems', () => {
  it('names each required question left empty, in words for its kind', () => {
    const problems = answerProblems(STARTER_KYC_QUESTIONNAIRE, { is_pep: true });
    expect(problems['employment_status']).toBe('Choose an option.');
    expect(problems['source_of_funds']).toBe('Choose at least one.');
    expect(problems['expected_monthly_volume_usd']).toBe('Enter a number.');
    expect(problems['us_tax_person']).toBe('Choose Yes or No.');
    expect(problems['pep_role']).toBe('Answer this question.');
    // Not asked until crypto is a source of funds.
    expect(problems['crypto_details']).toBeUndefined();
  });

  it('points out a number that is not one', () => {
    const problems = answerProblems(STARTER_KYC_QUESTIONNAIRE, { expected_monthly_volume_usd: Number.NaN });
    expect(problems['expected_monthly_volume_usd']).toBe('Enter a number, using digits only.');
  });

  it('finds nothing wrong with a complete set', () => {
    expect(
      answerProblems(STARTER_KYC_QUESTIONNAIRE, {
        employment_status: 'employed',
        source_of_funds: ['salary'],
        expected_monthly_volume_usd: 5000,
        is_pep: false,
        us_tax_person: false,
      }),
    ).toEqual({});
  });
});
