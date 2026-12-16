import { AlertTriangle, ArrowRight, FileText, Scale, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  CONSENSUS_MIN_MODELS,
  consensusReviewReason,
  judgeLabel,
  providerName,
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

function judgesSentence(labels: string[]): string {
  if (labels.length === 0) {
    return 'The built-in rules make the judgments. Turn on Jev, or list judging models under a text model, to have models make them.';
  }
  if (labels.length === 1) return `${labels[0]} makes the judgments.`;
  return `${labels.length} models judge together: ${labels.join(', ')}. The most cautious answer counts, so any one of them can send a check to a person.`;
}

/** One of the two jobs: what it is, and what does it in this workspace now. */
function Job(props: { icon: LucideIcon; title: string; what: string; children: ReactNode; testId: string }) {
  const Icon = props.icon;
  return (
    <div className="space-y-1.5 rounded-lg border border-border px-3 py-2.5" data-testid={props.testId}>
      <h4 className="flex items-center gap-2 text-[13px] font-medium text-ink-950">
        <Icon size={15} className="shrink-0 text-brand" aria-hidden />
        {props.title}
      </h4>
      <p className="text-[12.5px] leading-relaxed text-ink-600">{props.what}</p>
      <p className="text-[12.5px] leading-relaxed text-ink-900">{props.children}</p>
    </div>
  );
}

/**
 * Who judges this workspace's cases and who writes its reviewer summaries, as the server chose them
 * with the same function the investigation uses.
 */
export function ModelPlanNote({
  plan,
  policies,
}: {
  plan: ModelPlan;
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
      <h3 className="text-[13px] font-medium text-ink-950">Two jobs a model can do</h3>
      <div className="grid gap-2.5 md:grid-cols-2">
        <Job
          icon={Scale}
          title="Judging"
          testId="model-plan-job-judging"
          what="Answers the yes-or-no questions inside checks: is a screening hit the same person, does a document look altered, does a website show the business the applicant declared, is a news story about them. A judgment can send a check to a person. It never approves or declines a case. With several judges, the most cautious answer counts."
        >
          <span data-testid="model-plan-judges">{judgesSentence(plan.judges.map((j) => judgeLabel(j)))}</span>
        </Job>
        <Job
          icon={FileText}
          title="Summary"
          testId="model-plan-job-summary"
          what="Writes the short summary reviewers read at the top of each case. It decides nothing."
        >
          <span data-testid="model-plan-summary">
            {plan.summary
              ? `${plan.summary.modelId} via ${providerName(plan.summary.provider)} writes reviewer summaries.`
              : 'The built-in summary describes each case for reviewers. Set a summary model under a text model to have one write it.'}
          </span>
        </Job>
      </div>
      {unavailable.map((judge) => (
        <p
          key={judge.id}
          data-testid={`model-plan-unavailable-${judge.id}`}
          className="flex items-start gap-2.5 rounded-lg bg-review-soft px-3 py-2 text-[12.5px] leading-relaxed text-review"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {judgeLabel(judge)} cannot be asked: {judge.why}. Until that is fixed, every check that needs a
            judgment goes to a person.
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
