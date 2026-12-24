import { Scale, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import type { QuestionnaireProblem, QuestionnaireRule, QuestionnaireTemplate } from '@openkyc/core/browser';
import { thenFocus } from '../../lib/then-focus.ts';
import { StatusChip } from '../StatusChip.tsx';
import { FieldProblem } from './fields.tsx';
import { conditionGroupWords, EFFECT_WORDS } from './words.ts';

/**
 * What the answers lead to, each rule in words. A rule whose question was removed, or no longer
 * takes the answer the rule looks for, can never apply: it is marked, and can be taken out.
 */
export function QuestionnaireRules(props: {
  template: QuestionnaireTemplate;
  problems: readonly QuestionnaireProblem[];
  canEdit: boolean;
  onChange: (template: QuestionnaireTemplate) => void;
}) {
  const { template, problems } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const problemOf = (rule: QuestionnaireRule) =>
    problems.find((problem) => problem.at.kind === 'rule' && problem.at.ruleId === rule.id);
  const remove = (rule: QuestionnaireRule) => {
    thenFocus(
      () => props.onChange({ ...template, rules: template.rules.filter((r) => r.id !== rule.id) }),
      () => heading.current,
    );
  };

  return (
    <section className="rounded-xl border border-border p-3 sm:p-4" data-testid="questionnaire-rules">
      <h4
        ref={heading}
        tabIndex={-1}
        className="flex items-center gap-2 text-[13.5px] font-semibold text-ink-950"
      >
        <Scale size={14} className="text-brand" aria-hidden /> What the answers lead to
      </h4>
      {template.rules.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-ink-600" data-testid="questionnaire-rules-none">
          No rules. The answers are recorded on the case and change nothing by themselves.
        </p>
      ) : (
        <ul className="mt-2.5 space-y-2">
          {template.rules.map((rule) => {
            const problem = problemOf(rule);
            return (
              <li
                key={rule.id}
                data-testid={`questionnaire-rule-${rule.id}`}
                className={`rounded-lg px-3 py-2.5 text-[12.5px] ${
                  problem ? 'bg-declined-soft/50 ring-1 ring-declined/40' : 'bg-ink-50'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                  <div className="min-w-0 flex-[1_1_16rem]">
                    <p className="font-medium text-ink-950">{rule.name}</p>
                    <p className="mt-0.5 leading-relaxed text-ink-700">
                      When {conditionGroupWords(template, rule.when)}.
                    </p>
                    <p className="mt-0.5 leading-relaxed text-ink-600">The reviewer reads: “{rule.reason}”</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusChip tone="review" size="xs">
                      {EFFECT_WORDS[rule.effect]}
                    </StatusChip>
                    {rule.riskPoints > 0 && (
                      <StatusChip tone="neutral" size="xs">
                        +{rule.riskPoints} risk
                      </StatusChip>
                    )}
                  </div>
                </div>
                {problem && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <FieldProblem testId={`questionnaire-rule-problem-${rule.id}`}>
                      {problem.message} It can never apply.
                    </FieldProblem>
                    {props.canEdit && (
                      <button
                        type="button"
                        onClick={() => remove(rule)}
                        data-testid={`remove-questionnaire-rule-${rule.id}`}
                        className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 font-medium text-declined shadow-sm transition-colors hover:bg-declined-soft"
                      >
                        <Trash2 size={12} aria-hidden /> Remove the rule
                      </button>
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
