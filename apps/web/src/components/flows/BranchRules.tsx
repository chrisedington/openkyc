import { AlertCircle, ArrowRight, ChevronRight, GitBranch, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import type { WorkflowBranchRule, WorkflowDefinition } from '@openkyc/core/browser';
import { plural } from '../../lib/text.ts';
import { thenFocus } from '../../lib/then-focus.ts';
import { BranchRuleEditor } from './BranchRuleEditor.tsx';
import { freshId } from './ids.ts';
import { conditionName, conditionReason, ruleSentence, STEP_OPTIONS } from './words.ts';

const SMALL_BUTTON =
  'btn-press inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-800 transition-colors hover:bg-ink-50';

/** What the schema says is wrong with one rule, keyed from the rule: `action.reason`. */
function issuesOf(issues: ReadonlyMap<string, string>, index: number): Map<string, string> {
  const prefix = `branches.${index}.`;
  return new Map(
    [...issues].flatMap(([path, message]) =>
      path.startsWith(prefix) ? [[path.slice(prefix.length), message] as const] : [],
    ),
  );
}

/** A rule in words, with the reason a reviewer sees. */
function RuleWords({ rule }: { rule: WorkflowBranchRule }) {
  return (
    <div className="min-w-0">
      <p className="font-medium text-ink-950">{rule.name || 'Unnamed rule'}</p>
      <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-700">{ruleSentence(rule)}</p>
      {rule.action.kind !== 'add_tag' && rule.action.reason && (
        <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-600">
          The reviewer reads: “{rule.action.reason}”
        </p>
      )}
    </div>
  );
}

/**
 * A flow's rules: each looks at the case once its checks have run, and sends it to a person, asks
 * for a second reviewer or tags it. They run whichever view the editor is in, so the simple view
 * says how many there are and shows them in words; the advanced view edits them.
 */
export function BranchRules(props: {
  workflow: WorkflowDefinition;
  view: 'simple' | 'advanced';
  canEdit: boolean;
  /** What the schema says is wrong with the flow, by path: `branches.0.action.reason`. */
  issues: ReadonlyMap<string, string>;
  onChange: (branches: WorkflowBranchRule[]) => void;
  /** Opens the advanced view, where rules are edited. */
  onEditRules: () => void;
}) {
  const { workflow, view, canEdit, issues, onChange } = props;
  const rules = workflow.branches;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const find = (testId: string) => section.current?.querySelector<HTMLElement>(`[data-testid="${testId}"]`);

  const add = () => {
    const condition = { kind: 'risk_score_gte', threshold: 50 } as const;
    const rule: WorkflowBranchRule = {
      id: freshId('br-', new Set(rules.map((r) => r.id))),
      name: conditionName(condition),
      sourceNodeId: workflow.steps[0]?.id ?? 's-id',
      condition,
      action: { kind: 'route_review', reason: conditionReason(condition) },
    };
    thenFocus(
      () => {
        onChange([...rules, rule]);
        setEditing(rule.id);
      },
      () => find(`workflow-branch-name-${rule.id}`),
    );
  };
  const remove = (rule: WorkflowBranchRule) => {
    const at = rules.indexOf(rule);
    const next = rules[at + 1] ?? rules[at - 1];
    // The button that held the keyboard goes: on to the next rule, or to Add.
    thenFocus(
      () => onChange(rules.filter((r) => r.id !== rule.id)),
      () => find(next ? `edit-workflow-branch-${next.id}` : 'add-workflow-branch'),
    );
  };
  const finish = (rule: WorkflowBranchRule) => {
    thenFocus(
      () => setEditing(null),
      () => find(`edit-workflow-branch-${rule.id}`),
    );
  };

  const heading = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
          <GitBranch size={15} className="text-brand" aria-hidden /> Rules
          {rules.length > 0 && (
            <span className="tabular rounded-md bg-ink-100 px-1.5 py-0.5 text-[11.5px] font-medium text-ink-700">
              {rules.length}
            </span>
          )}
        </h3>
        <p className="mt-0.5 max-w-[70ch] text-[12.5px] leading-relaxed text-ink-600">
          Once a case’s checks have run, each rule looks at the result and can send the case to a person, ask
          for a second reviewer or tag it. Rules only add caution: none approves a case.
        </p>
      </div>
      {view === 'advanced' && canEdit && (
        <button type="button" onClick={add} data-testid="add-workflow-branch" className={SMALL_BUTTON}>
          <Plus size={14} aria-hidden /> Add a rule
        </button>
      )}
    </div>
  );

  if (view === 'simple') {
    return (
      <section ref={section} className="border-t border-border pt-5" data-testid="workflow-rules">
        {heading}
        {rules.length === 0 ? (
          <p className="mt-3 text-[12.5px] text-ink-600" data-testid="workflow-rules-none">
            This flow has no rules.{' '}
            {canEdit && (
              <button
                type="button"
                onClick={props.onEditRules}
                data-testid="workflow-rules-open-advanced"
                className="font-medium text-brand hover:underline"
              >
                Add one in the advanced view
              </button>
            )}
          </p>
        ) : (
          <div className="mt-3 rounded-xl border border-border">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((was) => !was)}
              data-testid="workflow-rules-toggle"
              className="flex w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left text-[13px] text-ink-800 transition-colors hover:bg-ink-50"
            >
              <ChevronRight
                size={14}
                aria-hidden
                className={`shrink-0 text-ink-500 transition-transform duration-150 ${open ? 'rotate-90' : ''}`}
              />
              <span>
                <span className="font-medium text-ink-950">
                  {plural(rules.length, 'rule runs', 'rules run')} on every case in this flow.
                </span>{' '}
                {open ? 'Hide' : 'Show'} {rules.length === 1 ? 'it' : 'them'}
              </span>
            </button>
            {open && (
              <div className="border-t border-border px-3.5 pb-3">
                <ul className="divide-y divide-border" data-testid="workflow-rules-summary">
                  {rules.map((rule) => (
                    <li key={rule.id} className="py-2.5">
                      <RuleWords rule={rule} />
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <button
                    type="button"
                    onClick={props.onEditRules}
                    data-testid="workflow-rules-open-advanced"
                    className={`${SMALL_BUTTON} mt-1`}
                  >
                    Edit rules <ArrowRight size={13} aria-hidden />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  const steps = workflow.steps.filter((step) => step.enabled);
  return (
    <section ref={section} className="border-t border-border pt-5" data-testid="workflow-advanced-graph">
      {heading}

      <div className="mt-4 rounded-xl bg-ink-50 p-3.5">
        <p className="text-[12px] font-medium text-ink-600">The order a case goes through</p>
        <ol className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-2" data-testid="workflow-pipeline">
          {steps.map((step) => (
            <li key={step.id} className="flex items-center gap-1.5">
              <span className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-900">
                {STEP_OPTIONS.find((option) => option.kind === step.kind)?.label ?? step.label}
              </span>
              <ArrowRight size={13} className="shrink-0 text-ink-500" aria-hidden />
            </li>
          ))}
          <li className="rounded-lg border border-brand/40 bg-brand-soft px-2.5 py-1.5 text-[12.5px] font-medium text-brand-strong">
            {plural(rules.length, 'rule', 'rules')}
          </li>
          <li className="flex items-center gap-1.5">
            <ArrowRight size={13} className="shrink-0 text-ink-500" aria-hidden />
            <span className="rounded-lg border border-border bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-ink-900">
              Decision
            </span>
          </li>
        </ol>
      </div>

      {rules.length === 0 ? (
        <p
          className="mt-3 rounded-xl border border-dashed border-border px-4 py-5 text-center text-[12.5px] text-ink-600"
          data-testid="workflow-rules-none"
        >
          No rules yet. Cases follow the steps above and the policy.
          {canEdit && ' Add a rule to send some of them to a person, whatever the policy allows.'}
        </p>
      ) : (
        <ul className="mt-3 space-y-2.5" data-testid="workflow-rules-list">
          {rules.map((rule, index) => {
            const mine = issuesOf(issues, index);
            const isEditing = canEdit && editing === rule.id;
            return (
              <li
                key={rule.id}
                data-testid={`workflow-branch-${rule.id}`}
                className={`rounded-xl border bg-white p-3.5 ${
                  mine.size > 0 ? 'border-declined/60' : isEditing ? 'border-ink-300' : 'border-border'
                }`}
              >
                {isEditing ? (
                  <>
                    <BranchRuleEditor
                      rule={rule}
                      issues={mine}
                      onChange={(next) => onChange(rules.map((r) => (r.id === rule.id ? next : r)))}
                    />
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                      <p className="min-w-0 text-[12.5px] text-ink-600">{ruleSentence(rule)}</p>
                      <button
                        type="button"
                        onClick={() => finish(rule)}
                        data-testid={`workflow-branch-done-${rule.id}`}
                        className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-ink-800"
                      >
                        Done
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <RuleWords rule={rule} />
                      {mine.size > 0 && (
                        <p
                          className="mt-1.5 flex items-start gap-1.5 text-[12px] text-declined"
                          data-testid={`workflow-branch-problem-${rule.id}`}
                        >
                          <AlertCircle size={12} className="mt-[3px] shrink-0" aria-hidden />
                          {[...mine.values()][0]}
                        </p>
                      )}
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            thenFocus(
                              () => setEditing(rule.id),
                              () => find(`workflow-branch-name-${rule.id}`),
                            );
                          }}
                          data-testid={`edit-workflow-branch-${rule.id}`}
                          aria-label={`Edit ${rule.name || 'this rule'}`}
                          className={SMALL_BUTTON}
                        >
                          <Pencil size={12} aria-hidden /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(rule)}
                          aria-label={`Remove ${rule.name || 'this rule'}`}
                          data-testid={`remove-workflow-branch-${rule.id}`}
                          className="btn-press rounded-lg p-2 text-ink-500 transition-colors hover:bg-declined-soft hover:text-declined"
                        >
                          <Trash2 size={14} aria-hidden />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
