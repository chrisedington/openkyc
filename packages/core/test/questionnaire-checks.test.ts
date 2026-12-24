import { describe, expect, it } from 'vitest';
import {
  conditionProblem,
  dependentsOf,
  evaluateQuestionnaire,
  optionValueFrom,
  questionnaireProblems,
  STARTER_KYC_QUESTIONNAIRE,
  type QuestionField,
  type QuestionnaireTemplate,
} from '../src/index.ts';

/** The starter questionnaire with one question changed, or removed when `change` returns null. */
function withField(
  fieldId: string,
  change: (field: QuestionField) => QuestionField | null,
): QuestionnaireTemplate {
  return {
    ...STARTER_KYC_QUESTIONNAIRE,
    sections: STARTER_KYC_QUESTIONNAIRE.sections.map((section) => ({
      ...section,
      fields: section.fields.flatMap((field) => {
        if (field.id !== fieldId) return [field];
        const next = change(field);
        return next ? [next] : [];
      }),
    })),
  };
}

const ANSWERS = {
  employment_status: 'employed',
  source_of_funds: ['salary'],
  expected_monthly_volume_usd: 1000,
  is_pep: false,
  us_tax_person: false,
};

describe('answers and options', () => {
  it('holds a choice to its options', () => {
    const result = evaluateQuestionnaire(STARTER_KYC_QUESTIONNAIRE, {
      ...ANSWERS,
      employment_status: 'astronaut',
    });
    expect(result.invalidFieldIds).toEqual(['employment_status']);
  });

  it('takes any text for a question changed from a choice to free text, whatever options it kept', () => {
    const template = withField('employment_status', (field) => ({ ...field, type: 'short_text' }));
    const result = evaluateQuestionnaire(template, { ...ANSWERS, employment_status: 'Runs a market stall' });
    expect(result.invalidFieldIds).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('adds no risk points from options a free-text question kept', () => {
    const template = withField('employment_status', (field) => ({ ...field, type: 'short_text' }));
    expect(evaluateQuestionnaire(template, { ...ANSWERS, employment_status: 'unemployed' }).riskPoints).toBe(
      0,
    );
  });
});

describe('what depends on a question', () => {
  it('names the rules and the conditional questions that read an answer', () => {
    const pep = dependentsOf(STARTER_KYC_QUESTIONNAIRE, 'is_pep');
    expect(pep.rules.map((rule) => rule.id)).toEqual(['rule-pep-review']);
    expect(pep.fields.map((field) => field.id)).toEqual(['pep_role']);
    expect(dependentsOf(STARTER_KYC_QUESTIONNAIRE, 'us_tax_person')).toEqual({
      rules: [],
      fields: [],
      sections: [],
    });
  });
});

describe('problems the schema cannot see', () => {
  it('finds none in the starter questionnaire', () => {
    expect(questionnaireProblems(STARTER_KYC_QUESTIONNAIRE)).toEqual([]);
  });

  it('marks the rule and the question left behind when a question is removed', () => {
    const problems = questionnaireProblems(withField('is_pep', () => null));
    expect(problems).toEqual([
      {
        at: { kind: 'field', fieldId: 'pep_role' },
        dangling: true,
        message: 'It depends on a question that was removed.',
      },
      {
        at: { kind: 'rule', ruleId: 'rule-pep-review' },
        dangling: true,
        message: 'It depends on a question that was removed.',
      },
    ]);
  });

  it('marks a rule that compares a number once its question takes text', () => {
    const template = withField('expected_monthly_volume_usd', (field) => ({ ...field, type: 'short_text' }));
    expect(questionnaireProblems(template).map((problem) => problem.at)).toEqual([
      { kind: 'rule', ruleId: 'rule-high-volume' },
    ]);
  });

  it('marks a rule that looks for an answer no longer offered', () => {
    const template = withField('source_of_funds', (field) => ({
      ...field,
      options: field.options?.filter((option) => option.value !== 'crypto'),
    }));
    const [rule] = STARTER_KYC_QUESTIONNAIRE.rules;
    const [condition] = rule?.when.conditions ?? [];
    if (!condition) throw new Error('The starter questionnaire has no rule to test with.');
    expect(conditionProblem(template, condition)).toBe(
      'It looks for the answer “crypto”, which “Primary source of funds” no longer offers.',
    );
    expect(conditionProblem(STARTER_KYC_QUESTIONNAIRE, condition)).toBeNull();
  });

  it('asks for answers on a choice with none, and for one value per answer', () => {
    const empty = withField('employment_status', (field) => ({ ...field, options: [] }));
    expect(questionnaireProblems(empty)).toEqual([
      {
        at: { kind: 'field', fieldId: 'employment_status' },
        dangling: false,
        message: 'Add at least one answer to choose from.',
      },
    ]);
    const repeated = withField('employment_status', (field) => ({
      ...field,
      options: [
        { value: 'employed', label: 'Employed', riskPoints: 0 },
        { value: 'employed', label: 'In work', riskPoints: 0 },
      ],
    }));
    expect(questionnaireProblems(repeated).map((problem) => problem.message)).toEqual([
      'Two answers are stored as “employed”.',
    ]);
  });
});

describe('an option value made from its label', () => {
  it('keeps letters and digits, joined by underscores', () => {
    expect(optionValueFrom('Self-employed / Founder')).toBe('self_employed_founder');
    expect(optionValueFrom('  Retired  ')).toBe('retired');
    expect(optionValueFrom('—')).toBe('');
  });
});
