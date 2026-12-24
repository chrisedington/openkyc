import type {
  FieldCondition,
  QuestionField,
  QuestionFieldType,
  QuestionnaireRule,
  QuestionnaireTemplate,
  QuestionSection,
} from './questionnaire.ts';

/** Whether a question is answered by choosing from its options. Only these questions have options. */
export const isChoiceType = (type: QuestionFieldType): boolean =>
  type === 'single_choice' || type === 'multi_choice';

/** A value for an option made from its label: "Self-employed / Founder" becomes `self_employed_founder`. */
export const optionValueFrom = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);

/** What reads a question's answer: rules, and the questions and sections shown only for some answers. */
export interface QuestionDependents {
  rules: QuestionnaireRule[];
  fields: QuestionField[];
  sections: QuestionSection[];
}

const asksAbout = (conditions: readonly FieldCondition[] | undefined, fieldId: string): boolean =>
  conditions?.some((condition) => condition.fieldId === fieldId) ?? false;

/** Everything in a questionnaire that depends on the answer to one question. */
export function dependentsOf(template: QuestionnaireTemplate, fieldId: string): QuestionDependents {
  return {
    rules: template.rules.filter((rule) => asksAbout(rule.when.conditions, fieldId)),
    fields: template.sections.flatMap((section) =>
      section.fields.filter(
        (field) => field.id !== fieldId && asksAbout(field.visibility?.conditions, fieldId),
      ),
    ),
    sections: template.sections.filter((section) => asksAbout(section.visibility?.conditions, fieldId)),
  };
}

const NUMBER_OPERATORS = new Set(['gt', 'gte', 'lt', 'lte']);

/**
 * Why a condition can no longer be met as it is written, or null when it can. A condition that asks
 * about a question that was removed, or about an answer the question no longer takes, never
 * matches: its rule stops firing, or its question is never shown.
 */
export function conditionProblem(template: QuestionnaireTemplate, condition: FieldCondition): string | null {
  const field = template.sections
    .flatMap((section) => section.fields)
    .find((candidate) => candidate.id === condition.fieldId);
  if (!field) return 'It depends on a question that was removed.';
  const asked = `“${field.label}”`;
  const expected = condition.value;
  if (NUMBER_OPERATORS.has(condition.operator) && field.type !== 'number') {
    return `It compares the answer to ${asked} with a number, and that question no longer takes one.`;
  }
  if (typeof expected === 'boolean' && field.type !== 'boolean' && field.type !== 'statement') {
    return `It expects yes or no from ${asked}, and that question no longer asks for it.`;
  }
  if (isChoiceType(field.type) && condition.operator !== 'is_set') {
    const offered = new Set((field.options ?? []).map((option) => option.value));
    const looked = Array.isArray(expected) ? expected : typeof expected === 'string' ? [expected] : [];
    const gone = looked.find((value) => !offered.has(value));
    if (gone !== undefined) return `It looks for the answer “${gone}”, which ${asked} no longer offers.`;
  }
  return null;
}

/** Something that stops a questionnaire being published, and where it is. */
export interface QuestionnaireProblem {
  at:
    | { kind: 'field'; fieldId: string }
    | { kind: 'section'; sectionId: string }
    | { kind: 'rule'; ruleId: string };
  /** A condition that can no longer be met, as opposed to something missing from the question. */
  dangling: boolean;
  message: string;
}

/**
 * What the schema cannot see: a choice question with nothing to choose, two answers stored under
 * one value, two questions under one id, and rules or conditions that can no longer be met. Each
 * would publish a questionnaire that an applicant cannot finish or whose rules silently stop.
 */
export function questionnaireProblems(template: QuestionnaireTemplate): QuestionnaireProblem[] {
  const problems: QuestionnaireProblem[] = [];
  const seen = new Set<string>();
  const firstBroken = (conditions: readonly FieldCondition[] | undefined) =>
    (conditions ?? []).map((condition) => conditionProblem(template, condition)).find((p) => p !== null);

  for (const section of template.sections) {
    const sectionBroken = firstBroken(section.visibility?.conditions);
    if (sectionBroken) {
      problems.push({
        at: { kind: 'section', sectionId: section.id },
        dangling: true,
        message: sectionBroken,
      });
    }
    for (const field of section.fields) {
      const at = { kind: 'field', fieldId: field.id } as const;
      if (seen.has(field.id)) {
        problems.push({ at, dangling: false, message: 'Another question has the same id.' });
      }
      seen.add(field.id);
      if (isChoiceType(field.type)) {
        const values = (field.options ?? []).map((option) => option.value);
        if (values.length === 0) {
          problems.push({ at, dangling: false, message: 'Add at least one answer to choose from.' });
        }
        const repeated = values.find((value, index) => value !== '' && values.indexOf(value) !== index);
        if (repeated !== undefined) {
          problems.push({ at, dangling: false, message: `Two answers are stored as “${repeated}”.` });
        }
      }
      const broken = firstBroken(field.visibility?.conditions);
      if (broken) problems.push({ at, dangling: true, message: broken });
    }
  }
  for (const rule of template.rules) {
    const broken = firstBroken(rule.when.conditions);
    if (broken) problems.push({ at: { kind: 'rule', ruleId: rule.id }, dangling: true, message: broken });
  }
  return problems;
}
