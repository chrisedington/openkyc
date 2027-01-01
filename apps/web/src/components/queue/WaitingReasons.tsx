import type { CaseListItem } from '@openkyc/core';
import {
  CHECK_REASON_CODES,
  CHECK_REASON_LABELS,
  FINAL_CASE_STATES,
  SERIOUS_REASON_CODES,
  type CheckReasonCode,
} from '@openkyc/core/browser';
import { CheckCircle2, Clock, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { plural } from '../../lib/text.ts';

const SHOWN = 3;

/**
 * Screening codes are left to the live count of open matches: the check's codes are written when
 * it runs, and stay after a reviewer has set every match aside.
 */
const MATCH_CODES: ReadonlySet<CheckReasonCode> = new Set<CheckReasonCode>([
  'POSSIBLE_SANCTIONS_MATCH',
  'POSSIBLE_PEP_MATCH',
  'POSSIBLE_WATCHLIST_MATCH',
]);

function Chip({ serious, title, children }: { serious: boolean; title?: string; children: ReactNode }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap ${
        serious ? 'bg-declined-soft text-declined' : 'bg-review-soft text-review'
      }`}
    >
      {children}
    </span>
  );
}

function Quiet({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-500">
      {icon}
      {children}
    </span>
  );
}

/** Why a case waits, in a few words per finding, serious ones first. */
export function WaitingReasons({ item, testId }: { item: CaseListItem; testId?: string }) {
  const body = (() => {
    if (item.externalSource) return <Quiet>Managed in {item.externalSource}</Quiet>;
    if (FINAL_CASE_STATES.has(item.state)) return <Quiet>Closed</Quiet>;
    if (item.state === 'investigating') {
      return (
        <Quiet icon={<Loader2 size={12} className="animate-spin text-agent" aria-hidden />}>Checking…</Quiet>
      );
    }
    if (item.checkCount === 0) {
      return item.state === 'awaiting_applicant' ? (
        <Quiet icon={<Clock size={12} aria-hidden />}>Applicant has not finished</Quiet>
      ) : (
        <Quiet>No checks ran</Quiet>
      );
    }
    const codes = item.reasonCodes.filter((code) => !MATCH_CODES.has(code));
    const matchChips = (item.confirmedMatchCount > 0 ? 1 : 0) + (item.openMatchCount > 0 ? 1 : 0);
    if (codes.length === 0 && matchChips === 0) {
      return (
        <Quiet icon={<CheckCircle2 size={12} className="text-approved" aria-hidden />}>
          <span className="text-ink-500">Every check passed</span>
        </Quiet>
      );
    }
    const room = Math.max(SHOWN - matchChips, 1);
    const hidden = codes.slice(room);
    return (
      <>
        {item.confirmedMatchCount > 0 && (
          <Chip serious title="A person confirmed a screening match as this subject.">
            {item.confirmedMatchCount === 1
              ? 'Confirmed match'
              : `${item.confirmedMatchCount} confirmed matches`}
          </Chip>
        )}
        {item.openMatchCount > 0 && (
          <Chip serious title="Screening matches nobody has set aside, confirmed or escalated yet.">
            {plural(item.openMatchCount, 'open match', 'open matches')}
          </Chip>
        )}
        {codes.slice(0, room).map((code) => (
          <Chip key={code} serious={SERIOUS_REASON_CODES.has(code)} title={CHECK_REASON_CODES[code]}>
            {CHECK_REASON_LABELS[code]}
          </Chip>
        ))}
        {hidden.length > 0 && (
          <span
            className="text-[11.5px] font-medium whitespace-nowrap text-ink-500"
            title={hidden.map((code) => CHECK_REASON_LABELS[code]).join(', ')}
          >
            +{hidden.length} more
            <span className="sr-only">: {hidden.map((code) => CHECK_REASON_LABELS[code]).join(', ')}</span>
          </span>
        )}
      </>
    );
  })();
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid={testId}>
      {body}
    </div>
  );
}
