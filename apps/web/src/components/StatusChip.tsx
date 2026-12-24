import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  ShieldAlert,
  Sparkles,
  UserRound,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';

export type ChipTone = 'approved' | 'review' | 'declined' | 'agent' | 'brand' | 'neutral';

const TONE_CLASS: Record<ChipTone, string> = {
  approved: 'bg-approved-soft text-approved',
  review: 'bg-review-soft text-review',
  declined: 'bg-declined-soft text-declined',
  agent: 'bg-agent-soft text-agent',
  brand: 'bg-brand-soft text-brand',
  neutral: 'bg-ink-100 text-ink-700',
};

export function StatusChip({
  tone = 'neutral',
  icon,
  children,
  size = 'sm',
  testId,
}: {
  tone?: ChipTone;
  icon?: ReactNode;
  children: ReactNode;
  size?: 'xs' | 'sm';
  testId?: string;
}) {
  return (
    <span
      data-testid={testId}
      className={`inline-flex items-center gap-1 rounded-full font-medium whitespace-nowrap ${
        size === 'xs' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-0.5 text-[12px]'
      } ${TONE_CLASS[tone]}`}
    >
      {icon}
      {children}
    </span>
  );
}

/** What each case state is called, wherever one is named: the chips, the search, the activity list. */
export const CASE_STATE_LABEL: Record<string, string> = {
  approved: 'Approved',
  declined: 'Declined',
  ready_for_review: 'Needs review',
  in_review: 'In review',
  awaiting_second_approval: 'Second approval',
  investigating: 'Investigating',
  awaiting_applicant: 'Waiting on applicant',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
};

/** A state's name, or the stored value in words when this version does not know it. */
export const caseStateLabel = (state: string): string => CASE_STATE_LABEL[state] ?? state.replace(/_/g, ' ');

export function CaseStateChip({ state }: { state: string }) {
  switch (state) {
    case 'approved':
      return (
        <StatusChip tone="approved" icon={<CheckCircle2 size={13} strokeWidth={2} />}>
          Approved
        </StatusChip>
      );
    case 'declined':
      return (
        <StatusChip tone="declined" icon={<XCircle size={13} strokeWidth={2} />}>
          Declined
        </StatusChip>
      );
    case 'ready_for_review':
      return (
        <StatusChip tone="review" icon={<Eye size={13} strokeWidth={2} />}>
          Needs review
        </StatusChip>
      );
    case 'in_review':
      return (
        <StatusChip tone="brand" icon={<Eye size={13} strokeWidth={2} />}>
          In review
        </StatusChip>
      );
    case 'awaiting_second_approval':
      return (
        <StatusChip tone="review" icon={<ShieldAlert size={13} strokeWidth={2} />}>
          Second approval
        </StatusChip>
      );
    case 'investigating':
      return (
        <StatusChip tone="agent" icon={<Sparkles size={13} strokeWidth={2} />}>
          Investigating
        </StatusChip>
      );
    case 'awaiting_applicant':
      return (
        <StatusChip tone="neutral" icon={<Clock size={13} strokeWidth={2} />}>
          Waiting on applicant
        </StatusChip>
      );
    case 'expired':
      return (
        <StatusChip tone="neutral" icon={<Clock size={13} strokeWidth={2} />}>
          Expired
        </StatusChip>
      );
    case 'withdrawn':
      return (
        <StatusChip tone="neutral" icon={<XCircle size={13} strokeWidth={2} />}>
          Withdrawn
        </StatusChip>
      );
    default:
      return <StatusChip tone="neutral">{state}</StatusChip>;
  }
}

export function SubjectBadge({ type }: { type: string }) {
  return type === 'business' ? (
    <StatusChip tone="neutral" size="xs" icon={<Building2 size={11} strokeWidth={1.75} />}>
      KYB
    </StatusChip>
  ) : (
    <StatusChip tone="neutral" size="xs" icon={<UserRound size={11} strokeWidth={1.75} />}>
      KYC
    </StatusChip>
  );
}

/** The case's risk, or "Not assessed" until its checks have run and there is something to score. */
export function RiskBadge({
  level,
  score,
  assessed = true,
}: {
  level: string;
  score?: number;
  assessed?: boolean;
}) {
  if (!assessed) {
    return (
      <StatusChip tone="neutral" size="xs" testId="risk-not-assessed">
        <span className="text-ink-500">Not assessed</span>
      </StatusChip>
    );
  }
  const tone: ChipTone = level === 'high' ? 'declined' : level === 'medium' ? 'review' : 'approved';
  const label = level === 'high' ? 'High' : level === 'medium' ? 'Medium' : 'Low';
  return (
    <StatusChip
      tone={tone}
      size="xs"
      icon={
        level === 'high' ? (
          <AlertTriangle size={11} strokeWidth={2} />
        ) : (
          <BadgeCheck size={11} strokeWidth={2} />
        )
      }
    >
      {label}
      {score !== undefined ? <span className="tabular">· {score}</span> : null}
    </StatusChip>
  );
}
