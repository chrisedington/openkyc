import {
  evaluateQuestionnaire,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';
import { useId } from 'react';

export function QuestionnaireStep({
  questionnaire,
  answers,
  onChange,
}: {
  questionnaire: QuestionnaireTemplate;
  answers: QuestionnaireAnswers;
  onChange: (next: QuestionnaireAnswers) => void;
}) {
  const qEval = evaluateQuestionnaire(questionnaire, answers);
  const base = useId();
  const idOf = (fieldId: string) => `${base}-${fieldId}`;

  return (
    <div className="space-y-4" data-testid="step-questionnaire">
      {questionnaire.sections.map((sec) => (
        <div key={sec.id} className="space-y-3">
          <p className="font-mono text-[10.5px] tracking-wider text-ink-500 uppercase">{sec.title}</p>
          {sec.fields
            .filter((f) => qEval.visibleFieldIds.includes(f.id))
            .map((f) => (
              <div key={f.id}>
                {/* Choice buttons are a group the label names; every other field is a control the label is for. */}
                {f.type === 'multi_choice' || f.type === 'boolean' ? (
                  <p id={idOf(f.id)} className="block text-[12.5px] font-medium text-ink-800">
                    {f.label} <RequiredMark required={f.required} />
                  </p>
                ) : (
                  <label htmlFor={idOf(f.id)} className="block text-[12.5px] font-medium text-ink-800">
                    {f.label} <RequiredMark required={f.required} />
                  </label>
                )}
                {f.type === 'single_choice' && (
                  <select
                    id={idOf(f.id)}
                    required={f.required}
                    data-testid={`q-field-${f.id}`}
                    value={String(answers[f.id] ?? '')}
                    onChange={(e) => onChange({ ...answers, [f.id]: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-[13px]"
                  >
                    <option value="">Choose an option…</option>
                    {f.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}
                {f.type === 'multi_choice' && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-labelledby={idOf(f.id)}>
                    {f.options?.map((o) => {
                      const cur = Array.isArray(answers[f.id]) ? (answers[f.id] as string[]) : [];
                      const on = cur.includes(o.value);
                      return (
                        <button
                          key={o.value}
                          type="button"
                          aria-pressed={on}
                          data-testid={`q-opt-${f.id}-${o.value}`}
                          onClick={() =>
                            onChange({
                              ...answers,
                              [f.id]: on ? cur.filter((x) => x !== o.value) : [...cur, o.value],
                            })
                          }
                          className={`rounded-lg border px-2.5 py-1 text-[12px] ${
                            on ? 'border-brand bg-brand-soft font-medium text-brand-strong' : 'border-border'
                          }`}
                        >
                          {o.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {f.type === 'boolean' && (
                  <div className="mt-1.5 flex gap-2" role="group" aria-labelledby={idOf(f.id)}>
                    {[true, false].map((val) => (
                      <button
                        key={String(val)}
                        type="button"
                        aria-pressed={answers[f.id] === val}
                        data-testid={`q-bool-${f.id}-${String(val)}`}
                        onClick={() => onChange({ ...answers, [f.id]: val })}
                        className={`rounded-lg border px-3.5 py-1.5 text-[12.5px] ${
                          answers[f.id] === val
                            ? 'border-brand bg-brand-soft font-medium text-brand-strong'
                            : 'border-border'
                        }`}
                      >
                        {val ? 'Yes' : 'No'}
                      </button>
                    ))}
                  </div>
                )}
                {(f.type === 'short_text' ||
                  f.type === 'long_text' ||
                  f.type === 'number' ||
                  f.type === 'date' ||
                  f.type === 'country') && (
                  <input
                    id={idOf(f.id)}
                    required={f.required}
                    data-testid={`q-field-${f.id}`}
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                    value={String(answers[f.id] ?? '')}
                    onChange={(e) =>
                      onChange({
                        ...answers,
                        [f.id]: f.type === 'number' ? Number(e.target.value) : e.target.value,
                      })
                    }
                    placeholder={f.placeholder}
                    className="mt-1 w-full rounded-xl border border-border px-3 py-2 text-[13px]"
                  />
                )}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}

/** A visible star for sighted readers; the words for everyone else. */
function RequiredMark(props: { required: boolean | undefined }) {
  if (!props.required) return null;
  return (
    <>
      <span className="text-declined" aria-hidden>
        *
      </span>
      <span className="sr-only">(required)</span>
    </>
  );
}
