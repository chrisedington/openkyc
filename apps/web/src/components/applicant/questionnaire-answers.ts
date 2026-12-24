import {
  evaluateQuestionnaire,
  type QuestionField,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';

const isEmpty = (value: QuestionnaireAnswers[string]) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/**
 * The answers to the questions that are asked. A question hidden by an earlier answer keeps what
 * was typed into it while it showed; that is dropped, since the server checks every answer it is
 * sent, shown or not. Hiding one question can hide another, so this repeats until nothing changes.
 */
export function askedAnswers(
  template: QuestionnaireTemplate,
  answers: QuestionnaireAnswers,
): QuestionnaireAnswers {
  let asked = Object.fromEntries(Object.entries(answers).filter(([, value]) => !isEmpty(value)));
  for (;;) {
    const visible = new Set(evaluateQuestionnaire(template, asked).visibleFieldIds);
    const kept = Object.fromEntries(Object.entries(asked).filter(([id]) => visible.has(id)));
    if (Object.keys(kept).length === Object.keys(asked).length) return kept;
    asked = kept;
  }
}

const MISSING: Partial<Record<QuestionField['type'], string>> = {
  single_choice: 'Choose an option.',
  multi_choice: 'Choose at least one.',
  boolean: 'Choose Yes or No.',
  number: 'Enter a number.',
  date: 'Enter a date.',
  country: 'Choose a country.',
  file: 'This form can’t take files yet.',
};

/** What is wrong with the answers, by question: the words to show under each. Empty when they can be sent. */
export function answerProblems(
  template: QuestionnaireTemplate,
  answers: QuestionnaireAnswers,
): Record<string, string> {
  const result = evaluateQuestionnaire(template, answers);
  const fields = new Map(template.sections.flatMap((s) => s.fields.map((f) => [f.id, f] as const)));
  const problems: Record<string, string> = {};
  for (const id of result.missingRequiredFieldIds) {
    problems[id] = MISSING[fields.get(id)?.type ?? 'short_text'] ?? 'Answer this question.';
  }
  for (const id of result.invalidFieldIds) {
    problems[id] =
      fields.get(id)?.type === 'number' ? 'Enter a number, using digits only.' : 'Check this answer.';
  }
  return problems;
}

/**
 * The number a person typed, however they group it: "250000", "250,000", "250 000" and "1,5" are
 * all numbers to them. Undefined for nothing typed; NaN for something that is not a number, which
 * is then pointed out rather than quietly read as zero.
 */
export function typedNumber(raw: string): number | undefined {
  const text = raw.replaceAll(/\s/g, '');
  if (text === '') return undefined;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return Number(text.replaceAll(',', ''));
  if (/^-?\d+,\d+$/.test(text)) return Number(text.replace(',', '.'));
  return /^-?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : Number.NaN;
}
