import { useId, type ReactNode } from 'react';
import { CHECK_KINDS, type WorkflowBranchRule } from '@openkyc/core/browser';
import { CountryCodes } from '../policy/CountryCodesField.tsx';
import { fieldClass, FieldProblem, NumberField } from './fields.tsx';
import {
  ACTION_CHOICES,
  CHECK_WORDS,
  CONDITION_CHOICES,
  conditionName,
  conditionReason,
  FLAG_WORDS,
} from './words.ts';

type Condition = WorkflowBranchRule['condition'];
type Action = WorkflowBranchRule['action'];

/** A condition of the chosen kind, with a value to start from. */
function conditionOf(kind: Condition['kind']): Condition {
  switch (kind) {
    case 'risk_score_gte':
      return { kind, threshold: 50 };
    case 'country_in':
      return { kind, countries: [] };
    case 'check_status':
      return { kind, checkKind: 'id_document', status: 'failed' };
    case 'questionnaire_flag':
      return { kind, flag: 'review' };
    case 'sanctions_possible_match':
    case 'device_vpn_detected':
      return { kind };
  }
}

/** An action of the chosen kind, keeping the reason already written where the new kind has one. */
function actionOf(kind: Action['kind'], was: Action): Action {
  if (kind === 'add_tag') return { kind, tag: '' };
  return { kind, reason: was.kind === 'add_tag' ? '' : was.reason };
}

/**
 * The rule looking at something else. Its name and reason follow along while they are still the
 * ones written for it, so a rule never keeps words about what it used to look at.
 */
function withCondition(rule: WorkflowBranchRule, condition: Condition): WorkflowBranchRule {
  const { action } = rule;
  return {
    ...rule,
    name: rule.name === conditionName(rule.condition) ? conditionName(condition) : rule.name,
    condition,
    action:
      action.kind !== 'add_tag' && action.reason === conditionReason(rule.condition)
        ? { ...action, reason: conditionReason(condition) }
        : action,
  };
}

function Part(props: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[5.5rem_1fr] sm:items-start sm:gap-3">
      <label htmlFor={props.htmlFor} className="pt-1.5 text-[12.5px] font-medium text-ink-600">
        {props.label}
      </label>
      <div className="min-w-0">{props.children}</div>
    </div>
  );
}

/**
 * One rule of a flow, open for editing: what it looks at, what it does, and the words a reviewer
 * sees. `issues` holds what the schema says is wrong, keyed from the rule: `action.reason`.
 */
export function BranchRuleEditor(props: {
  rule: WorkflowBranchRule;
  issues: ReadonlyMap<string, string>;
  onChange: (rule: WorkflowBranchRule) => void;
}) {
  const { rule, issues, onChange } = props;
  const id = useId();
  const { condition, action } = rule;
  const problem = (path: string) => {
    const message = issues.get(path);
    return message ? (
      <FieldProblem
        id={`${id}-${path}`}
        testId={`workflow-branch-${path.replace('.', '-')}-error-${rule.id}`}
      >
        {message}
      </FieldProblem>
    ) : null;
  };
  const described = (path: string) => (issues.has(path) ? `${id}-${path}` : undefined);
  const countriesProblem = [...issues].find(([path]) => path.startsWith('condition.countries'))?.[1];

  return (
    <div className="space-y-3">
      <Part label="Name" htmlFor={`${id}-name`}>
        <input
          id={`${id}-name`}
          value={rule.name}
          onChange={(e) => onChange({ ...rule, name: e.target.value })}
          aria-invalid={issues.has('name')}
          aria-describedby={described('name')}
          data-testid={`workflow-branch-name-${rule.id}`}
          className={fieldClass(issues.has('name'), 'w-full max-w-md font-medium')}
        />
        {problem('name')}
      </Part>

      <Part label="When" htmlFor={`${id}-when`}>
        <div className="flex flex-wrap items-center gap-2">
          <select
            id={`${id}-when`}
            value={condition.kind}
            onChange={(e) => {
              const kind = CONDITION_CHOICES.find((choice) => choice.kind === e.target.value)?.kind;
              if (kind) onChange(withCondition(rule, conditionOf(kind)));
            }}
            data-testid={`workflow-branch-condition-${rule.id}`}
            className={fieldClass(false, 'max-w-full')}
          >
            {CONDITION_CHOICES.map((choice) => (
              <option key={choice.kind} value={choice.kind}>
                {choice.label}
              </option>
            ))}
          </select>

          {condition.kind === 'risk_score_gte' && (
            <span className="flex items-center gap-2 text-[12.5px] text-ink-600">
              <NumberField
                value={condition.threshold}
                onChange={(threshold) => onChange(withCondition(rule, { ...condition, threshold }))}
                min={0}
                max={100}
                label="Risk score, from 0 to 100"
                invalid={issues.has('condition.threshold')}
                describedBy={described('condition.threshold')}
                testId={`workflow-branch-threshold-${rule.id}`}
              />
              or more, out of 100
            </span>
          )}

          {condition.kind === 'check_status' && (
            <>
              <select
                value={condition.checkKind}
                onChange={(e) => {
                  const checkKind = CHECK_KINDS.find((kind) => kind === e.target.value);
                  if (checkKind) onChange(withCondition(rule, { ...condition, checkKind }));
                }}
                aria-label="Which check"
                data-testid={`workflow-branch-check-${rule.id}`}
                className={fieldClass(false, 'max-w-full')}
              >
                {CHECK_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {CHECK_WORDS[kind]}
                  </option>
                ))}
              </select>
              <select
                value={condition.status}
                onChange={(e) =>
                  onChange(
                    withCondition(rule, {
                      ...condition,
                      status: e.target.value === 'review' ? 'review' : 'failed',
                    }),
                  )
                }
                aria-label="How the check ends"
                data-testid={`workflow-branch-check-status-${rule.id}`}
                className={fieldClass(false)}
              >
                <option value="failed">fails</option>
                <option value="review">needs a review</option>
              </select>
            </>
          )}

          {condition.kind === 'questionnaire_flag' && (
            <select
              value={condition.flag}
              onChange={(e) => {
                const flag = (['review', 'edd', 'second_approval'] as const).find(
                  (f) => f === e.target.value,
                );
                if (flag) onChange(withCondition(rule, { ...condition, flag }));
              }}
              aria-label="What the questionnaire asks for"
              data-testid={`workflow-branch-flag-${rule.id}`}
              className={fieldClass(false)}
            >
              {(['review', 'edd', 'second_approval'] as const).map((flag) => (
                <option key={flag} value={flag}>
                  {FLAG_WORDS[flag]}
                </option>
              ))}
            </select>
          )}
        </div>
        {problem('condition.threshold')}

        {condition.kind === 'country_in' && (
          <div className="mt-2.5">
            <p className="mb-2 text-[12.5px] text-ink-600">
              As a nationality, a document’s country, an address or a company’s jurisdiction.
            </p>
            <CountryCodes
              codes={condition.countries}
              readOnly={false}
              onChange={(countries) => onChange(withCondition(rule, { ...condition, countries }))}
              testId={`workflow-branch-country-${rule.id}`}
              listTestId={`workflow-branch-countries-${rule.id}`}
              error={countriesProblem}
            />
          </div>
        )}
      </Part>

      <Part label="Then" htmlFor={`${id}-then`}>
        <select
          id={`${id}-then`}
          value={action.kind}
          onChange={(e) => {
            const kind = ACTION_CHOICES.find((choice) => choice.kind === e.target.value)?.kind;
            if (kind) onChange({ ...rule, action: actionOf(kind, action) });
          }}
          data-testid={`workflow-branch-action-${rule.id}`}
          className={fieldClass(false, 'max-w-full')}
        >
          {ACTION_CHOICES.map((choice) => (
            <option key={choice.kind} value={choice.kind}>
              {choice.label}
            </option>
          ))}
        </select>
      </Part>

      {action.kind === 'add_tag' ? (
        <Part label="Tag" htmlFor={`${id}-tag`}>
          <input
            id={`${id}-tag`}
            value={action.tag}
            onChange={(e) => onChange({ ...rule, action: { ...action, tag: e.target.value } })}
            placeholder="Such as vip or crypto"
            aria-invalid={issues.has('action.tag')}
            aria-describedby={described('action.tag')}
            data-testid={`workflow-branch-tag-${rule.id}`}
            className={fieldClass(issues.has('action.tag'), 'w-full max-w-xs')}
          />
          {problem('action.tag')}
        </Part>
      ) : (
        <Part label="Reason" htmlFor={`${id}-reason`}>
          <input
            id={`${id}-reason`}
            value={action.reason}
            onChange={(e) => onChange({ ...rule, action: { ...action, reason: e.target.value } })}
            placeholder="What the reviewer reads on the case"
            aria-invalid={issues.has('action.reason')}
            aria-describedby={described('action.reason')}
            data-testid={`workflow-branch-reason-${rule.id}`}
            className={fieldClass(issues.has('action.reason'), 'w-full')}
          />
          {problem('action.reason') ?? (
            <p className="mt-1 text-[12px] text-ink-600">Shown to the reviewer on the case.</p>
          )}
        </Part>
      )}
    </div>
  );
}
