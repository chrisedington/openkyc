import {
  countryCode,
  evaluateQuestionnaire,
  type QuestionField,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';
import { Info } from 'lucide-react';
import { useId, useState } from 'react';
import { CHOICE, CHOICE_OFF, CONTROL, CountryOptions, describedBy, Field } from './fields.tsx';
import { typedNumber } from './questionnaire-answers.ts';

type Answer = QuestionnaireAnswers[string];

/** A number as typed: kept as text here, so "1." or "250,000" can be typed, and read as it changes. */
function NumberInput(props: {
  id: string;
  field: QuestionField;
  value: Answer;
  invalid: boolean;
  describedBy: string | undefined;
  onChange: (next: number | undefined) => void;
}) {
  const [raw, setRaw] = useState(
    typeof props.value === 'number' && Number.isFinite(props.value) ? String(props.value) : '',
  );
  return (
    <input
      id={props.id}
      name={props.field.id}
      required={props.field.required}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      enterKeyHint="next"
      value={raw}
      onChange={(e) => {
        setRaw(e.target.value);
        props.onChange(typedNumber(e.target.value));
      }}
      placeholder={props.field.placeholder}
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      data-testid={`q-field-${props.field.id}`}
      className={`${CONTROL} tabular`}
    />
  );
}

export function QuestionnaireStep({
  questionnaire,
  answers,
  onChange,
  problems,
  business,
}: {
  questionnaire: QuestionnaireTemplate;
  answers: QuestionnaireAnswers;
  onChange: (next: QuestionnaireAnswers) => void;
  /** What is wrong, by question, once the person has tried to go on. */
  problems: Record<string, string>;
  business: string;
}) {
  const qEval = evaluateQuestionnaire(questionnaire, answers);
  const base = useId();
  const idOf = (fieldId: string) => `${base}-${fieldId}`;
  const set = (fieldId: string, value: Answer) => onChange({ ...answers, [fieldId]: value });

  const control = (f: QuestionField) => {
    const id = idOf(f.id);
    const value = answers[f.id];
    const problem = problems[f.id];
    const shared = {
      id,
      name: f.id,
      required: f.required,
      'aria-invalid': problem ? true : undefined,
      'aria-describedby': describedBy(id, { hint: f.description, error: problem }),
      'data-testid': `q-field-${f.id}`,
      className: CONTROL,
    } as const;
    switch (f.type) {
      case 'single_choice':
        return (
          <select
            {...shared}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => set(f.id, e.target.value)}
          >
            <option value="">Choose an option…</option>
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        );
      case 'country':
        return (
          <select
            {...shared}
            value={typeof value === 'string' ? (countryCode(value) ?? '') : ''}
            onChange={(e) => set(f.id, e.target.value)}
          >
            <CountryOptions placeholder="Choose a country…" />
          </select>
        );
      case 'multi_choice': {
        const chosen = Array.isArray(value) ? value : [];
        return (
          <div
            className="mt-2 flex flex-wrap gap-2"
            role="group"
            aria-labelledby={id}
            aria-describedby={describedBy(id, { hint: f.description, error: problem })}
            data-invalid={problem ? true : undefined}
          >
            {f.options?.map((o) => {
              const on = chosen.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  aria-pressed={on}
                  data-testid={`q-opt-${f.id}-${o.value}`}
                  onClick={() => set(f.id, on ? chosen.filter((x) => x !== o.value) : [...chosen, o.value])}
                  className={`${CHOICE} text-left ${on ? '' : CHOICE_OFF}`}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        );
      }
      case 'boolean':
        return (
          <div
            className="mt-2 grid grid-cols-2 gap-2"
            role="group"
            aria-labelledby={id}
            aria-describedby={describedBy(id, { hint: f.description, error: problem })}
            data-invalid={problem ? true : undefined}
          >
            {[true, false].map((val) => (
              <button
                key={String(val)}
                type="button"
                aria-pressed={value === val}
                data-testid={`q-bool-${f.id}-${String(val)}`}
                onClick={() => set(f.id, val)}
                className={`${CHOICE} ${value === val ? '' : CHOICE_OFF}`}
              >
                {val ? 'Yes' : 'No'}
              </button>
            ))}
          </div>
        );
      case 'number':
        return (
          <NumberInput
            id={id}
            field={f}
            value={value}
            invalid={Boolean(problem)}
            describedBy={shared['aria-describedby']}
            onChange={(next) => set(f.id, next)}
          />
        );
      case 'long_text':
        return (
          <textarea
            {...shared}
            rows={3}
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => set(f.id, e.target.value)}
            placeholder={f.placeholder}
          />
        );
      case 'short_text':
      case 'date':
        return (
          <input
            {...shared}
            type={f.type === 'date' ? 'date' : 'text'}
            enterKeyHint="next"
            value={typeof value === 'string' ? value : ''}
            onChange={(e) => set(f.id, e.target.value)}
            placeholder={f.placeholder}
          />
        );
      default:
        // A file question: this form has no way to take one, so it says so rather than show nothing.
        return (
          <p
            className="mt-2 flex items-start gap-2 rounded-xl bg-surface-2 px-3.5 py-3 text-[13px] leading-snug text-ink-700"
            data-testid={`q-field-${f.id}`}
            data-invalid={problem ? true : undefined}
          >
            <Info size={15} className="mt-px shrink-0 text-ink-500" aria-hidden />
            This form can’t take files yet. Ask {business} how to send this one.
          </p>
        );
    }
  };

  return (
    <div className="space-y-7" data-testid="step-questionnaire">
      {questionnaire.sections.map((sec) => {
        const fields = sec.fields.filter((f) => qEval.visibleFieldIds.includes(f.id));
        if (fields.length === 0) return null;
        return (
          <section key={sec.id} className="space-y-4" aria-labelledby={idOf(`section-${sec.id}`)}>
            <div>
              <h2 id={idOf(`section-${sec.id}`)} className="text-[15px] font-semibold text-ink-950">
                {sec.title}
              </h2>
              {sec.description && (
                <p className="body-pretty mt-0.5 text-[13px] leading-relaxed text-ink-500">
                  {sec.description}
                </p>
              )}
            </div>
            {fields.map((f) =>
              f.type === 'statement' ? (
                // Something the person is told, not asked: the case page shows no answer for it.
                <p
                  key={f.id}
                  className="body-pretty rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-700"
                  data-testid={`q-statement-${f.id}`}
                >
                  {f.label}
                  {f.description && (
                    <span className="mt-1 block text-[12.5px] text-ink-500">{f.description}</span>
                  )}
                </p>
              ) : (
                <Field
                  key={f.id}
                  id={idOf(f.id)}
                  label={f.label}
                  optional={!f.required}
                  group={f.type === 'multi_choice' || f.type === 'boolean' || f.type === 'file'}
                  hint={f.description}
                  error={problems[f.id]}
                  errorTestId={`q-error-${f.id}`}
                >
                  {control(f)}
                </Field>
              ),
            )}
          </section>
        );
      })}
    </div>
  );
}
