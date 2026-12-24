import type { QuestionnaireAnswers, QuestionnaireTemplate } from '@openkyc/core/browser';
import { formatDay } from '../../lib/time.ts';

type Field = QuestionnaireTemplate['sections'][number]['fields'][number];
type Answer = QuestionnaireAnswers[string];

/** What a question left blank reads as. */
export const NOT_ANSWERED = 'Not answered';

/**
 * An applicant's answer in the words they chose it by. A choice is stored as its option's value,
 * which is a key such as `over_1m`; the reviewer reads the option's label. An option the template
 * no longer has keeps its stored value.
 */
export function answerText(field: Pick<Field, 'type' | 'options'>, answer: Answer): string {
  if (answer === null || answer === undefined || answer === '') return NOT_ANSWERED;
  if (typeof answer === 'boolean') return answer ? 'Yes' : 'No';
  const label = (value: string) => field.options?.find((o) => o.value === value)?.label ?? value;
  if (Array.isArray(answer)) return answer.length === 0 ? NOT_ANSWERED : answer.map(label).join(', ');
  if (typeof answer === 'number') return answer.toLocaleString('en');
  if (field.type === 'date') return formatDay(answer) || answer;
  return label(answer);
}
