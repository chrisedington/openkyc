import { useId } from 'react';
import {
  evaluateQuestionnaire,
  type QuestionField,
  type QuestionnaireAnswers,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';
import { StatusChip } from '../StatusChip.tsx';

const INPUT =
  'mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] text-ink-950 transition-colors placeholder:text-ink-500 hover:border-ink-300 focus:border-ink-400';
const CHOICE = (on: boolean) =>
  `btn-press rounded-lg border px-3 py-1 text-[12.5px] font-medium transition-colors ${
    on
      ? 'border-brand bg-brand-soft text-brand-strong'
      : 'border-border bg-white text-ink-800 hover:border-ink-300 hover:bg-ink-50'
  }`;

function PreviewField(props: {
  field: QuestionField;
  value: QuestionnaireAnswers[string];
  onAnswer: (value: QuestionnaireAnswers[string]) => void;
}) {
  const { field, value, onAnswer } = props;
  const id = useId();
  const label = (
    <>
      {field.label}{' '}
      {field.required && field.type !== 'statement' && (
        <span className="text-declined" title="Required">
          *<span className="sr-only"> required</span>
        </span>
      )}
    </>
  );
  const labelClass = 'block text-[12.5px] font-medium text-ink-800';

  if (field.type === 'statement' || field.type === 'file') {
    return (
      <div>
        <p className={labelClass}>{field.label}</p>
        {field.type === 'file' && (
          <p className="mt-0.5 text-[12px] text-ink-600">The applicant’s form cannot take a file yet.</p>
        )}
      </div>
    );
  }
  if (field.type === 'multi_choice' || field.type === 'boolean') {
    const chosen = Array.isArray(value) ? value : [];
    return (
      <div role="group" aria-labelledby={id}>
        <p id={id} className={labelClass}>
          {label}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {field.type === 'boolean'
            ? [true, false].map((answer) => (
                <button
                  key={String(answer)}
                  type="button"
                  aria-pressed={value === answer}
                  data-testid={`preview-answer-${field.id}-${answer ? 'yes' : 'no'}`}
                  onClick={() => onAnswer(answer)}
                  className={CHOICE(value === answer)}
                >
                  {answer ? 'Yes' : 'No'}
                </button>
              ))
            : (field.options ?? []).map((option) => {
                const on = chosen.includes(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={on}
                    data-testid={`preview-answer-${field.id}-${option.value}`}
                    onClick={() =>
                      onAnswer(on ? chosen.filter((v) => v !== option.value) : [...chosen, option.value])
                    }
                    className={CHOICE(on)}
                  >
                    {option.label}
                  </button>
                );
              })}
        </div>
      </div>
    );
  }
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {field.type === 'single_choice' ? (
        <select
          id={id}
          data-testid={`preview-answer-${field.id}`}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onAnswer(e.target.value)}
          className={INPUT}
        >
          <option value="">Select…</option>
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : field.type === 'long_text' ? (
        <textarea
          id={id}
          rows={3}
          data-testid={`preview-answer-${field.id}`}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onAnswer(e.target.value)}
          placeholder={field.placeholder}
          className={INPUT}
        />
      ) : (
        <input
          id={id}
          data-testid={`preview-answer-${field.id}`}
          type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
          value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
          onChange={(e) =>
            onAnswer(
              field.type !== 'number'
                ? e.target.value
                : // An emptied number is no answer, not zero.
                  e.target.value.trim() === ''
                  ? undefined
                  : Number(e.target.value),
            )
          }
          placeholder={field.placeholder}
          className={INPUT}
        />
      )}
    </div>
  );
}

/**
 * The questionnaire as it would be answered, with what the answers given so far lead to. Nothing
 * typed here is kept.
 */
export function QuestionnairePreview(props: {
  template: QuestionnaireTemplate;
  answers: QuestionnaireAnswers;
  onAnswers: (answers: QuestionnaireAnswers) => void;
}) {
  const { template, answers } = props;
  const result = evaluateQuestionnaire(template, answers);
  return (
    <div className="space-y-5" data-testid="questionnaire-live-preview">
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-50 px-3.5 py-2.5 text-[12.5px]"
        data-testid="questionnaire-preview-outcome"
      >
        <span className="font-medium text-ink-800">With these answers</span>
        {(result.requiresReview || result.triggeredRules.length === 0) && (
          <StatusChip tone={result.requiresReview ? 'review' : 'neutral'} size="xs">
            {result.requiresReview ? 'A person reviews the case' : 'No rule applies'}
          </StatusChip>
        )}
        <span className="tabular text-ink-600">Risk points: +{result.riskPoints}</span>
        {result.triggeredRules.map((rule) => (
          <StatusChip key={rule.ruleId} tone="review" size="xs">
            {rule.name}
          </StatusChip>
        ))}
      </div>

      {template.sections.map((section) => {
        const fields = section.fields.filter((field) => result.visibleFieldIds.includes(field.id));
        if (fields.length === 0) return null;
        return (
          <div key={section.id} className="space-y-3.5 rounded-xl border border-border p-4">
            <h4 className="font-semibold text-ink-950">{section.title}</h4>
            {fields.map((field) => (
              <PreviewField
                key={field.id}
                field={field}
                value={answers[field.id]}
                onAnswer={(value) => props.onAnswers({ ...answers, [field.id]: value })}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}
