import { ShieldAlert, ShieldCheck, ShieldX, TrendingUp, type LucideIcon } from 'lucide-react';
import { labelFromKey, type ScreeningMatchStatus } from '@openkyc/core/browser';
import { StatusChip } from '../StatusChip.tsx';

type Tone = 'approved' | 'declined' | 'review';

const MATCH_STATUS: Record<ScreeningMatchStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  pending: { label: 'Needs a person', tone: 'review', icon: ShieldAlert },
  escalated: { label: 'Escalated', tone: 'review', icon: TrendingUp },
  false_positive: { label: 'Not a match', tone: 'approved', icon: ShieldCheck },
  confirmed_match: { label: 'Confirmed match', tone: 'declined', icon: ShieldX },
};

/** How a match's status reads, wherever a match is shown. */
export const matchStatusOf = (status: string): { label: string; tone: Tone; icon: LucideIcon } =>
  MATCH_STATUS[status as ScreeningMatchStatus] ?? {
    label: labelFromKey(status),
    tone: 'review',
    icon: ShieldAlert,
  };

/** A match's status as a chip: its colour, its icon and its name, the same on the case and in the queue. */
export function MatchStatusChip({ status }: { status: string }) {
  const { label, tone, icon: Icon } = matchStatusOf(status);
  return (
    <StatusChip tone={tone} size="xs" icon={<Icon size={11} strokeWidth={2} aria-hidden />}>
      {label}
    </StatusChip>
  );
}

/** What each kind of list is called, wherever a match names the list it is on. */
export const LIST_CATEGORY_LABEL: Record<string, string> = {
  sanctions: 'Sanctions',
  pep: 'PEP',
  adverse_media: 'Adverse media',
  watchlist: 'Watch list',
};

/** A list category's name, or the stored value in words when this version does not know it. */
export const listCategoryLabel = (category: string): string =>
  LIST_CATEGORY_LABEL[category] ?? labelFromKey(category);

/**
 * Who on the case a match is about, as the check recorded it: "Director", "UBO (33.3%)". Only the
 * first letter is touched, so an abbreviation and a share keep their own form.
 */
export const subjectRoleLabel = (role: string): string => role.charAt(0).toUpperCase() + role.slice(1);

/** The decision model's view, set apart from the facts: a person still decides. */
export function LikelyNotAMatch({ probability }: { probability: number }) {
  return (
    <span
      className="rounded-md bg-agent-soft px-1.5 py-0.5 font-mono text-[11.5px] whitespace-nowrap text-agent tabular"
      title="The decision model's estimate that this is not the same person. A person decides."
    >
      likely not a match {Math.round(probability * 100)}%
    </span>
  );
}
