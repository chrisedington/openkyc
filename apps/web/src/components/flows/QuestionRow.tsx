import { AlertTriangle, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  dependentsOf,
  isChoiceType,
  questionnaireProblems,
  type QuestionField,
  type QuestionFieldType,
  type QuestionnaireProblem,
  type QuestionnaireTemplate,
} from '@openkyc/core/browser';
import { listed } from '../../lib/text.ts';
import { fieldClass, FieldProblem } from './fields.tsx';
import { OptionsEditor } from './OptionsEditor.tsx';
import { conditionGroupWords, OFFERED_QUESTION_TYPES, QUESTION_TYPE_WORDS } from './words.ts';

/** A question with its type changed: only a choice keeps answers to choose from. */
export function retyped(field: QuestionField, type: QuestionFieldType): QuestionField {
  if (isChoiceType(type)) return { ...field, type, options: field.options ?? [] };
  const { options: _options, ...rest } = field;
  return { ...rest, type };
}

/** The template with one question replaced, or taken out when `next` is null. */
export function withField(
  template: QuestionnaireTemplate,
  fieldId: string,
  next: QuestionField | null,
): QuestionnaireTemplate {
  return {
    ...template,
    sections: template.sections.map((section) => ({
      ...section,
      fields: section.fields.flatMap((field) => (field.id !== fieldId ? [field] : next ? [next] : [])),
    })),
  };
}

/** What a problem is about, by the name the editor shows: "the rule “PEP review”". */
function named(template: QuestionnaireTemplate, at: QuestionnaireProblem['at']): string {
  if (at.kind === 'rule') return `the rule “${template.rules.find((r) => r.id === at.ruleId)?.name ?? ''}”`;
  if (at.kind === 'section') {
    return `the section “${template.sections.find((s) => s.id === at.sectionId)?.title ?? ''}”`;
  }
  const field = template.sections.flatMap((s) => s.fields).find((f) => f.id === at.fieldId);
  return `the question “${field?.label ?? ''}”`;
}

const placeOf = (problem: QuestionnaireProblem) => JSON.stringify(problem.at);

/** What would stop working if the template became `after`: rules and conditions that can no longer be met. */
function newlyBroken(before: QuestionnaireTemplate, after: QuestionnaireTemplate): string[] {
  const already = new Set(
    questionnaireProblems(before)
      .filter((p) => p.dangling)
      .map(placeOf),
  );
  return questionnaireProblems(after)
    .filter((problem) => problem.dangling && !already.has(placeOf(problem)))
    .map((problem) => named(after, problem.at));
}

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What is being asked: who reads the answer, and whether the change would stop them ever applying. */
type Asking =
  | { kind: 'remove'; readers: string[]; breaks: true }
  | { kind: 'retype'; type: QuestionFieldType; readers: string[]; breaks: boolean };

/**
 * One question in the editor: its words, the kind of answer it takes, the answers to choose from
 * when it is a choice, and what stops it being published. Removing it, or changing its answer type,
 * asks first when rules or other questions depend on the answer.
 */
export function QuestionRow(props: {
  template: QuestionnaireTemplate;
  field: QuestionField;
  /** The values its answers had when last published. */
  publishedOptions: ReadonlySet<string>;
  /** What the schema says is wrong with this question, keyed from it: `label`, `options.0.label`. */
  issues: ReadonlyMap<string, string>;
  /** What else stops it being published: no answers to choose from, or a condition that cannot be met. */
  problems: readonly QuestionnaireProblem[];
  canEdit: boolean;
  onChange: (template: QuestionnaireTemplate) => void;
  /** Takes the question out and moves the keyboard on. */
  onRemove: () => void;
}) {
  const { template, field, issues, canEdit, onChange } = props;
  const id = useId();
  const [asking, setAsking] = useState<Asking | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const typeSelect = useRef<HTMLSelectElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef<Asking['kind'] | null>(null);
  // The keyboard follows the question both ways: to the safe answer, then back to what was pressed.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current === 'remove') removeButton.current?.focus();
    else if (wasAsking.current === 'retype') typeSelect.current?.focus();
    wasAsking.current = asking?.kind ?? null;
  }, [asking]);

  const update = (next: QuestionField) => onChange(withField(template, field.id, next));
  /** Everything that reads this answer, by the name the editor shows. */
  const readers = () => {
    const { rules, fields, sections } = dependentsOf(template, field.id);
    return [
      ...rules.map((rule) => `the rule “${rule.name}”`),
      ...fields.map((other) => `the question “${other.label}”`),
      ...sections.map((section) => `the section “${section.title}”`),
    ];
  };
  const askToRemove = () => {
    const reading = readers();
    if (reading.length === 0) props.onRemove();
    else setAsking({ kind: 'remove', readers: reading, breaks: true });
  };
  const askToRetype = (type: QuestionFieldType) => {
    const reading = readers();
    if (reading.length === 0) return update(retyped(field, type));
    const broken = newlyBroken(template, withField(template, field.id, retyped(field, type)));
    setAsking({
      kind: 'retype',
      type,
      readers: broken.length > 0 ? broken : reading,
      breaks: broken.length > 0,
    });
  };

  const one = asking?.readers.length === 1;
  const labelProblem = issues.get('label');
  const optionIssues = new Map(
    [...issues].flatMap(([path, message]) =>
      path.startsWith('options.') ? [[path.slice('options.'.length), message] as const] : [],
    ),
  );
  const dangling = props.problems.find((problem) => problem.dangling);
  const types = OFFERED_QUESTION_TYPES.includes(field.type)
    ? OFFERED_QUESTION_TYPES
    : [field.type, ...OFFERED_QUESTION_TYPES];

  return (
    <li
      data-testid={`question-${field.id}`}
      className={`rounded-xl border bg-white p-2.5 sm:p-3 ${
        issues.size > 0 || props.problems.length > 0 ? 'border-declined/60' : 'border-border'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          value={field.label}
          onChange={(e) => update({ ...field, label: e.target.value })}
          aria-label="Question"
          aria-invalid={Boolean(labelProblem)}
          aria-describedby={labelProblem ? `${id}-label` : undefined}
          placeholder="Write the question"
          data-testid={`question-label-${field.id}`}
          className={fieldClass(Boolean(labelProblem), 'min-w-[200px] flex-[1_1_16rem] font-medium')}
        />
        <select
          ref={typeSelect}
          value={field.type}
          onChange={(e) => {
            const type = types.find((candidate) => candidate === e.target.value);
            if (type && type !== field.type) askToRetype(type);
          }}
          aria-label="Kind of answer"
          data-testid={`question-type-${field.id}`}
          className={fieldClass(false, 'max-w-full')}
        >
          {types.map((type) => (
            <option key={type} value={type}>
              {QUESTION_TYPE_WORDS[type]}
            </option>
          ))}
        </select>
        {field.type !== 'statement' && (
          <label className="flex cursor-pointer items-center gap-1.5 rounded-md px-1 py-1 text-[12.5px] text-ink-700 has-[:disabled]:cursor-default">
            <input
              type="checkbox"
              checked={field.required}
              onChange={(e) => update({ ...field, required: e.target.checked })}
              data-testid={`question-required-${field.id}`}
              className="size-3.5 accent-[var(--ink-950)]"
            />
            Required
          </label>
        )}
        {canEdit && (
          <button
            ref={removeButton}
            type="button"
            onClick={askToRemove}
            aria-label={`Remove ${field.label || 'this question'}`}
            data-testid={`remove-question-${field.id}`}
            className="btn-press ml-auto rounded-lg p-2 text-ink-500 transition-colors hover:bg-declined-soft hover:text-declined"
          >
            <Trash2 size={14} aria-hidden />
          </button>
        )}
      </div>
      {labelProblem && (
        <FieldProblem id={`${id}-label`} testId={`question-label-error-${field.id}`}>
          {labelProblem}
        </FieldProblem>
      )}

      {field.type === 'file' && (
        <FieldProblem testId={`question-file-note-${field.id}`}>
          The applicant’s form has no way to send a file yet, so nobody can answer this. Choose another kind
          of answer.
        </FieldProblem>
      )}

      {field.visibility && field.visibility.conditions.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-600">
          <span data-testid={`question-shown-when-${field.id}`}>
            Asked only when {conditionGroupWords(template, field.visibility)}.
          </span>
          {dangling && canEdit && (
            <button
              type="button"
              onClick={() => {
                const { visibility: _visibility, ...rest } = field;
                update(rest);
              }}
              data-testid={`question-always-ask-${field.id}`}
              className="btn-press rounded-md px-1.5 py-0.5 font-medium text-brand transition-colors hover:bg-brand-soft"
            >
              Always ask it
            </button>
          )}
        </div>
      )}

      {isChoiceType(field.type) && (
        <OptionsEditor
          fieldId={field.id}
          options={field.options ?? []}
          published={props.publishedOptions}
          issues={optionIssues}
          canEdit={canEdit}
          onChange={(options) => update({ ...field, options })}
        />
      )}

      {props.problems.map((problem) => (
        <FieldProblem key={problem.message} testId={`question-problem-${field.id}`}>
          {problem.message}
        </FieldProblem>
      ))}

      {asking && (
        <div
          role="group"
          aria-label={asking.kind === 'remove' ? 'Remove this question?' : 'Change the kind of answer?'}
          data-testid={`question-depends-${field.id}`}
          className="fade-in mt-3 rounded-lg bg-review-soft px-3 py-2.5 text-[12.5px] text-ink-800"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setAsking(null);
          }}
        >
          <p className="flex items-start gap-2">
            <AlertTriangle size={14} className="mt-[2px] shrink-0 text-review" aria-hidden />
            <span data-testid={`question-depends-what-${field.id}`}>
              {capitalised(listed(asking.readers))} {one ? 'reads' : 'read'} this answer.{' '}
              {asking.kind === 'remove'
                ? 'Without the question'
                : `With ${QUESTION_TYPE_WORDS[asking.type].toLowerCase()} as the answer`}
              {asking.breaks
                ? `, ${one ? 'it' : 'they'} can never apply, and the questionnaire cannot be published until ${
                    one ? 'it is' : 'they are'
                  } fixed or removed.`
                : `, ${one ? 'it' : 'they'} may stop applying. Check ${one ? 'it' : 'them'} with “Try it out” afterwards.`}
            </span>
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5 pl-[22px]">
            <button
              ref={keep}
              type="button"
              onClick={() => setAsking(null)}
              data-testid={`question-depends-keep-${field.id}`}
              className="btn-press rounded-lg bg-white px-2.5 py-1 font-medium text-ink-800 shadow-sm transition-colors hover:bg-ink-50"
            >
              {asking.kind === 'remove' ? 'Keep the question' : 'Keep it as it is'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (asking.kind === 'remove') return props.onRemove();
                update(retyped(field, asking.type));
                setAsking(null);
              }}
              data-testid={`question-depends-confirm-${field.id}`}
              className="btn-press rounded-lg px-2.5 py-1 font-medium text-declined transition-colors hover:bg-declined-soft"
            >
              {asking.kind === 'remove' ? 'Remove anyway' : 'Change anyway'}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
