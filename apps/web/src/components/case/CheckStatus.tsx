import { CheckCircle2, Eye, XCircle } from 'lucide-react';
import { CHECK_REASON_CODES, isCheckReasonCode } from '@openkyc/core/browser';
import { StatusChip, type ChipTone } from '../StatusChip.tsx';
import { CheckAnswers } from './ModelAnswers.tsx';
import type { CheckRow } from './types.ts';

export const checkTone = (status: string): ChipTone =>
  status === 'passed' ? 'approved' : status === 'failed' ? 'declined' : 'review';

const DOT: Record<string, string> = { passed: 'bg-approved', failed: 'bg-declined', review: 'bg-review' };

const STATUS_LABEL: Record<string, string> = {
  passed: 'Passed',
  failed: 'Failed',
  review: 'Needs a person',
};

export function CheckIcon({ status, size = 16 }: { status: string; size?: number }) {
  if (status === 'passed') return <CheckCircle2 size={size} className="shrink-0 text-approved" />;
  if (status === 'failed') return <XCircle size={size} className="shrink-0 text-declined" />;
  return <Eye size={size} className="shrink-0 text-review" />;
}

export function CheckChip({ status }: { status: string }) {
  return (
    <StatusChip tone={checkTone(status)} size="xs" icon={<CheckIcon status={status} size={11} />}>
      {STATUS_LABEL[status] ?? status}
    </StatusChip>
  );
}

/**
 * Why a check did not pass, in the words the API documents for each reason code. A check a
 * reviewer has since passed (every screening match set aside) keeps its codes, but they no longer
 * describe it, so they are not shown.
 */
export function ReasonList({ check }: { check: CheckRow }) {
  const reasons = check.reasonCodes.filter(isCheckReasonCode);
  if (reasons.length === 0 || check.status === 'passed') return null;
  return (
    <ul className="mt-2 space-y-1" data-testid={`check-reasons-${check.kind}`}>
      {reasons.map((code) => (
        <li key={code} className="flex gap-2 text-[12.5px] text-ink-600">
          <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${DOT[check.status] ?? 'bg-review'}`} />
          <span>
            {CHECK_REASON_CODES[code]} <code className="font-mono text-[10.5px] text-ink-400">{code}</code>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A check's name, status, what it found and why it did not pass. */
export function CheckHeading({ check }: { check: CheckRow }) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-ink-950">{check.label}</span>
        <CheckChip status={check.status} />
      </div>
      <p className="mt-1 text-[12.5px] text-ink-600">{check.detail}</p>
      <ReasonList check={check} />
      {check.status !== 'passed' &&
        check.warnings
          .filter((w) => w !== check.detail)
          .map((w) => (
            <p key={w} className="mt-1.5 text-[12.5px] text-ink-500">
              {w}
            </p>
          ))}
      <CheckAnswers check={check} />
    </div>
  );
}
