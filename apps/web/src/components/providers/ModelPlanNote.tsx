import { AlertTriangle, ArrowRight, FileText, Scale } from 'lucide-react';
import { Link } from 'react-router';
import {
  CONSENSUS_MIN_MODELS,
  consensusReviewReason,
  type ModelPlan,
  type PlannedJudge,
  type PolicyConfig,
} from '@openkyc/core/browser';

/** A published policy, as much of it as the note needs. */
export interface PolicyForPlan {
  slug: string;
  name: string;
  config: PolicyConfig;
}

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
export function ModelPlanNote({
  plan,
  nameOf,
  policies,
}: {
  plan: ModelPlan;
  nameOf: (provider: string) => string;
  /** The workspace's policies, to say which would send every case to a person with this plan. */
  policies: readonly PolicyForPlan[];
}) {
  const unavailable = plan.judges.filter(
    (j): j is Extract<PlannedJudge, { kind: 'unavailable' }> => j.kind === 'unavailable',
  );
  // Counted as the investigation counts them: a model that cannot be asked judges nothing.
  const judging = plan.judges.length - unavailable.length;
  const shortOfJudges = policies.filter((p) => consensusReviewReason(p.config, judging) !== null);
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
      {shortOfJudges.map((policy) => (
        <p
          key={policy.slug}
          data-testid={`model-plan-consensus-${policy.slug}`}
          className="flex items-start gap-2.5 rounded-lg bg-review-soft px-3 py-2 text-[12.5px] leading-relaxed text-review"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {policy.name} approves on its own only when {CONSENSUS_MIN_MODELS} or more models judge, and{' '}
            {judging === 0 ? 'no model can' : `only ${judging} can`}. Until more can, every case under it
            waits for a person.{' '}
            <Link
              to="/policies"
              data-testid={`model-plan-consensus-link-${policy.slug}`}
              className="inline-flex items-center gap-1 font-medium underline decoration-review/40 underline-offset-2 hover:decoration-review"
            >
              Change the policy <ArrowRight size={12} aria-hidden />
            </Link>
          </span>
        </p>
      ))}
    </div>
  );
}
