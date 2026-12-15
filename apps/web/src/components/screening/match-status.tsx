import type { ScreeningMatchStatus } from '@openkyc/core/browser';

type Tone = 'approved' | 'declined' | 'review';

const MATCH_STATUS: Record<ScreeningMatchStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Needs a person', tone: 'review' },
  escalated: { label: 'Escalated', tone: 'review' },
  false_positive: { label: 'Not a match', tone: 'approved' },
  confirmed_match: { label: 'Confirmed match', tone: 'declined' },
};

/** How a match's status reads, wherever a match is shown. */
export const matchStatusOf = (status: string): { label: string; tone: Tone } =>
  MATCH_STATUS[status as ScreeningMatchStatus] ?? { label: status, tone: 'review' };

/** The decision model's view, set apart from the facts: a person still decides. */
export function LikelyNotAMatch({ probability }: { probability: number }) {
  return (
    <span
      className="rounded-md bg-agent-soft px-1.5 py-0.5 font-mono text-[11.5px] text-agent tabular"
      title="The decision model's estimate that this is not the same person. A person decides."
    >
      likely not a match {Math.round(probability * 100)}%
    </span>
  );
}
