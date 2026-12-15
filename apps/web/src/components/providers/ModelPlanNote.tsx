import { AlertTriangle, FileText, Scale } from 'lucide-react';
import type { ModelPlan, PlannedJudge } from '@openkyc/core/browser';

/** A judge as a reviewer would name it: the model, and the provider it is reached through. */
export function judgeLabel(judge: PlannedJudge, nameOf: (provider: string) => string): string {
  if (judge.kind === 'jev') return nameOf(judge.provider);
  if (judge.kind === 'text') return `${judge.modelId} via ${nameOf(judge.provider)}`;
  const prefix = `judge:${judge.provider}:`;
  return judge.id.startsWith(prefix)
    ? `${judge.id.slice(prefix.length)} via ${nameOf(judge.provider)}`
    : nameOf(judge.provider);
}

function judgesSentence(labels: string[]): string {
  if (labels.length === 0) {
    return 'The built-in rules make the judgments: whether a screening hit is the same person, whether a document looks altered, whether a website shows the declared business, and whether news is about the subject. Turn on Jev, or list judging models under a text model, to have models make them.';
  }
  if (labels.length === 1) return `${labels[0]} makes the judgments.`;
  return `${labels.length} models judge together: ${labels.join(', ')}. The most cautious answer counts, so any one of them can send a check to a person.`;
}

/**
 * Who judges this workspace's cases and who writes its reviewer summaries, as the server chose them
 * with the same function the investigation uses.
 */
export function ModelPlanNote({ plan, nameOf }: { plan: ModelPlan; nameOf: (provider: string) => string }) {
  const unavailable = plan.judges.filter(
    (j): j is Extract<PlannedJudge, { kind: 'unavailable' }> => j.kind === 'unavailable',
  );
  return (
    <div className="space-y-2.5 px-4 py-4 sm:px-5" data-testid="model-plan">
      <p className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-800">
        <Scale size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden />
        <span data-testid="model-plan-judges">
          {judgesSentence(plan.judges.map((j) => judgeLabel(j, nameOf)))}
        </span>
      </p>
      <p className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-800">
        <FileText size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden />
        <span data-testid="model-plan-summary">
          {plan.summary
            ? `${plan.summary.modelId} via ${nameOf(plan.summary.provider)} writes reviewer summaries.`
            : 'The built-in summary describes each case for reviewers. Set a summary model under a text model to have one write it.'}
        </span>
      </p>
      {unavailable.map((judge) => (
        <p
          key={judge.id}
          data-testid={`model-plan-unavailable-${judge.id}`}
          className="flex items-start gap-2.5 rounded-lg bg-review-soft px-3 py-2 text-[12.5px] leading-relaxed text-review"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {judgeLabel(judge, nameOf)} cannot be asked: {judge.why}. Until that is fixed, every check that
            needs a judgment goes to a person.
          </span>
        </p>
      ))}
    </div>
  );
}
