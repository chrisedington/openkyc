import { Plus, X } from 'lucide-react';
import { useRef } from 'react';
import { optionValueFrom, type QuestionOption } from '@openkyc/core/browser';
import { thenFocus } from '../../lib/then-focus.ts';
import { fieldClass, FieldProblem, NumberField } from './fields.tsx';

/**
 * The answers a choice question offers. Each has the words the applicant reads, the value stored
 * with the case, and the risk points choosing it adds. The value follows the words until someone
 * edits it; one that is already published stays as it is, since rules and past answers refer to it.
 */
export function OptionsEditor(props: {
  fieldId: string;
  options: readonly QuestionOption[];
  /** The values this question had when it was last published. */
  published: ReadonlySet<string>;
  /** What the schema says is wrong, keyed from the options: `1.label`. */
  issues: ReadonlyMap<string, string>;
  canEdit: boolean;
  onChange: (options: QuestionOption[]) => void;
}) {
  const { fieldId, options, issues, onChange } = props;
  const list = useRef<HTMLDivElement>(null);
  const find = (testId: string) => list.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const patch = (at: number, next: Partial<QuestionOption>) =>
    onChange(options.map((option, index) => (index === at ? { ...option, ...next } : option)));

  const relabel = (at: number, label: string) => {
    const option = options[at];
    if (!option) return;
    const follows = !props.published.has(option.value) && option.value === optionValueFrom(option.label);
    patch(at, follows ? { label, value: optionValueFrom(label) } : { label });
  };
  const add = () => {
    thenFocus(
      () => onChange([...options, { label: '', value: '', riskPoints: 0 }]),
      () => find(`option-label-${fieldId}-${options.length}`),
    );
  };
  const remove = (at: number) => {
    // Rows are numbered, so the one after takes this one's place; the last gives way to the one before.
    thenFocus(
      () => onChange(options.filter((_, index) => index !== at)),
      () =>
        find(
          options.length === 1
            ? `add-option-${fieldId}`
            : `option-label-${fieldId}-${Math.min(at, options.length - 2)}`,
        ),
    );
  };

  return (
    <div
      ref={list}
      className="mt-3 rounded-lg bg-ink-50 p-2.5 sm:p-3"
      data-testid={`question-options-${fieldId}`}
    >
      <p className="text-[12.5px] font-medium text-ink-700">Answers to choose from</p>
      {options.length > 0 && (
        <div className="mt-2 hidden grid-cols-[1fr_10rem_5.5rem_2rem] gap-2 text-[11.5px] text-ink-600 sm:grid">
          <span>What the applicant reads</span>
          <span>Stored as</span>
          <span>Risk points</span>
        </div>
      )}
      <ul className="mt-1.5 space-y-2">
        {options.map((option, at) => {
          const labelProblem = issues.get(`${at}.label`);
          // An answer not written yet has no value either: one mark says so, not two.
          const valueProblem = labelProblem ? undefined : issues.get(`${at}.value`);
          const pointsProblem = issues.get(`${at}.riskPoints`);
          return (
            // Options have no id of their own; their place in the list is what tells them apart.
            // oxlint-disable-next-line react/no-array-index-key
            <li key={at}>
              <div className="grid grid-cols-[1fr_3.25rem_2rem] gap-2 sm:grid-cols-[1fr_10rem_5.5rem_2rem]">
                <input
                  value={option.label}
                  onChange={(e) => relabel(at, e.target.value)}
                  placeholder="Such as Employed"
                  aria-label={`Answer ${at + 1}`}
                  aria-invalid={Boolean(labelProblem)}
                  data-testid={`option-label-${fieldId}-${at}`}
                  className={fieldClass(Boolean(labelProblem), 'col-span-2 min-w-0 sm:col-span-1')}
                />
                <input
                  value={option.value}
                  onChange={(e) => patch(at, { value: e.target.value })}
                  placeholder="Stored as"
                  aria-label={`Answer ${at + 1} is stored as`}
                  aria-invalid={Boolean(valueProblem)}
                  spellCheck={false}
                  autoCapitalize="none"
                  data-testid={`option-value-${fieldId}-${at}`}
                  className={fieldClass(
                    Boolean(valueProblem),
                    'order-3 min-w-0 font-mono text-[12px] sm:order-none',
                  )}
                />
                <span className="order-4 col-span-2 flex items-center gap-1.5 sm:order-none sm:col-span-1">
                  <span className="text-[11.5px] text-ink-600 sm:hidden">Risk</span>
                  <NumberField
                    value={option.riskPoints}
                    onChange={(riskPoints) => patch(at, { riskPoints })}
                    min={0}
                    max={50}
                    label={`Risk points for answer ${at + 1}`}
                    invalid={Boolean(pointsProblem)}
                    testId={`option-points-${fieldId}-${at}`}
                    className="w-full min-w-0"
                  />
                </span>
                {props.canEdit && (
                  <button
                    type="button"
                    onClick={() => remove(at)}
                    aria-label={`Remove answer ${option.label || at + 1}`}
                    data-testid={`remove-option-${fieldId}-${at}`}
                    className="btn-press order-2 flex size-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-declined-soft hover:text-declined sm:order-none"
                  >
                    <X size={14} aria-hidden />
                  </button>
                )}
              </div>
              {(labelProblem ?? valueProblem ?? pointsProblem) && (
                <FieldProblem testId={`option-problem-${fieldId}-${at}`}>
                  {labelProblem ?? valueProblem ?? pointsProblem}
                </FieldProblem>
              )}
            </li>
          );
        })}
      </ul>
      {props.canEdit && (
        <button
          type="button"
          onClick={add}
          data-testid={`add-option-${fieldId}`}
          className="btn-press mt-2 inline-flex items-center gap-1 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-800 transition-colors hover:bg-ink-50"
        >
          <Plus size={13} aria-hidden /> Add an answer
        </button>
      )}
    </div>
  );
}
