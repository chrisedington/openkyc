import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { DECLINE_REASON_COPY, type DeclineReason } from '@openkyc/core/browser';
import { listed } from '../../lib/text.ts';
import { formatMoment } from '../../lib/time.ts';
import { secondReviewReasonsFor, type CaseAbilities } from './abilities.ts';
import { closingDecision, proposalOf } from './decisions.ts';
import { REQUEST_STEP_LABEL } from './DecisionComposer.tsx';
import { NextCase } from './NextCase.tsx';
import { NobodyElseConfirms, SecondApprovalReasons } from './SecondReviewerNote.tsx';
import type { CaseDetailPayload } from './types.ts';
import type { NameOf } from './use-team.ts';

function DeclineReasonLine({ reason }: { reason: DeclineReason | null }) {
  if (!reason) return null;
  return (
    <p className="mt-0.5 text-ink-600" data-testid="case-decline-reason">
      The applicant can be told:{' '}
      <span className="font-medium text-ink-950">{DECLINE_REASON_COPY[reason].label}</span>
    </p>
  );
}

const stepName = (step: string): string =>
  (REQUEST_STEP_LABEL as Record<string, string | undefined>)[step]?.toLowerCase() ?? step.replace(/_/g, ' ');

interface Closing {
  createdAt: string;
  /** Why it closed; `quoted` when a person wrote it. */
  reason: string | null;
  quoted: boolean;
  by?: string | null;
}

/** When a closed case closed, by whom when a person did it, and why. */
function closingOf(data: CaseDetailPayload): Closing | undefined {
  const { state } = data.case;
  // A withdrawal and a link that ran out are not decisions: each is on the audit entry that closed
  // the case.
  if (state === 'withdrawn') {
    const entry = data.auditEvents.findLast((ev) => ev.action === 'case.withdrawn');
    return entry && { createdAt: entry.createdAt, reason: entry.reason, quoted: true, by: entry.actorUserId };
  }
  if (state === 'expired') {
    const entry = data.auditEvents.findLast((ev) => ev.action === 'case.applicant_timed_out');
    return (
      entry && {
        createdAt: entry.createdAt,
        reason: 'The applicant did not finish before their link ran out.',
        quoted: false,
      }
    );
  }
  const closing = closingDecision(data.decisions);
  return closing && { ...closing, quoted: !closing.byPolicy, by: closing.actorUserId };
}

function Banner({
  tone,
  icon,
  children,
  testId,
}: {
  tone: 'neutral' | 'agent' | 'review' | 'approved' | 'declined';
  icon: ReactNode;
  children: ReactNode;
  testId: string;
}) {
  const tones = {
    neutral: 'bg-ink-50 text-ink-700',
    agent: 'bg-agent-soft/70 text-ink-800',
    review: 'bg-review-soft/70 text-ink-800',
    approved: 'bg-approved-soft/70 text-ink-800',
    declined: 'bg-declined-soft/70 text-ink-800',
  };
  return (
    <div className={`mt-4 flex gap-3 rounded-xl px-4 py-3 ${tones[tone]}`} data-testid={testId}>
      <span className="mt-0.5 shrink-0" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-[13px]">{children}</div>
    </div>
  );
}

/** Where the case stands, under its header: what it waits for, or how it closed. */
export function StateBanner({
  data,
  abilities,
  userId,
  nameOf,
}: {
  data: CaseDetailPayload;
  abilities: CaseAbilities;
  userId: string | undefined;
  nameOf: NameOf;
}) {
  const c = data.case;
  switch (c.state) {
    case 'awaiting_applicant':
      return (
        <Banner
          tone="neutral"
          icon={<Clock size={16} className="text-ink-500" />}
          testId="case-banner-waiting"
        >
          <p className="font-medium">Waiting for the applicant</p>
          {c.requestedSteps.length > 0 ? (
            <p className="mt-0.5 text-ink-600">
              They were asked to redo the {listed(c.requestedSteps.map(stepName))}.
              {c.rfiMessage ? ` The message they see: “${c.rfiMessage}”` : ''}
            </p>
          ) : (
            <p className="mt-0.5 text-ink-600">
              The checks run as soon as they finish. This page updates by itself.
            </p>
          )}
          {c.requestedSteps.length > 0 && <NextCase currentId={c.id} />}
        </Banner>
      );
    case 'investigating':
      return (
        <Banner
          tone="agent"
          icon={<Loader2 size={16} className="animate-spin text-agent" />}
          testId="case-banner-investigating"
        >
          <p className="font-medium">Checking the case</p>
          <p className="mt-0.5 text-ink-600">
            Reading documents, screening and checking registries. This page updates by itself.
          </p>
        </Banner>
      );
    case 'awaiting_second_approval': {
      const proposal = proposalOf(data.decisions);
      const proposer = nameOf(proposal?.actorUserId);
      return (
        <Banner
          tone="review"
          icon={<Clock size={16} className="text-review" />}
          testId="case-banner-second-approval"
        >
          <p className="font-medium">
            Proposed: {c.pendingOutcome === 'declined' ? 'decline' : 'approve'}. A second reviewer must
            confirm.
          </p>
          {abilities.ownProposal ? (
            <p className="mt-0.5 text-ink-600">You proposed this, so someone else has to confirm it.</p>
          ) : (
            proposal && (
              <p className="mt-0.5 break-words text-ink-600" data-testid="case-proposal-reason">
                {proposer && proposer !== 'You' ? `${proposer}: ` : ''}“{proposal.reason}”
              </p>
            )
          )}
          {c.pendingOutcome === 'declined' && <DeclineReasonLine reason={c.declineReason} />}
          <SecondApprovalReasons
            reasons={secondReviewReasonsFor(data, c.pendingOutcome === 'declined' ? 'declined' : 'approved')}
            testId="case-second-approval-reasons"
          />
          {!abilities.ownProposal && !abilities.secondApprove && (
            <p className="mt-1.5 text-ink-600" data-testid="case-second-approval-who">
              A senior reviewer, an admin or an owner confirms it.
            </p>
          )}
          {abilities.ownProposal && <NobodyElseConfirms userId={userId} waiting />}
          {abilities.ownProposal && <NextCase currentId={c.id} />}
        </Banner>
      );
    }
    case 'approved':
    case 'declined':
    case 'withdrawn':
    case 'expired': {
      const ok = c.state === 'approved';
      const closing = closingOf(data);
      const by = nameOf(closing?.by);
      return (
        <Banner
          tone={ok ? 'approved' : c.state === 'declined' ? 'declined' : 'neutral'}
          icon={
            ok ? (
              <CheckCircle2 size={16} className="text-approved" />
            ) : (
              <XCircle size={16} className={c.state === 'declined' ? 'text-declined' : 'text-ink-500'} />
            )
          }
          testId="case-banner-final"
        >
          <p className="font-medium">
            {ok
              ? 'Approved'
              : c.state === 'declined'
                ? 'Declined'
                : c.state === 'withdrawn'
                  ? 'Withdrawn'
                  : 'Expired'}
            {closing && (
              <span className="font-normal text-ink-600">
                {' '}
                · <time dateTime={closing.createdAt}>{formatMoment(closing.createdAt)}</time>
                {by ? ` · by ${by === 'You' ? 'you' : by}` : closing.quoted ? '' : ' · automatically'}
              </span>
            )}
          </p>
          {closing?.reason && (
            <p className="mt-0.5 break-words text-ink-600" data-testid="case-closing-reason">
              {closing.quoted ? `“${closing.reason}”` : closing.reason}
            </p>
          )}
          {c.state === 'declined' && <DeclineReasonLine reason={c.declineReason} />}
          <NextCase currentId={c.id} />
        </Banner>
      );
    }
    default:
      return null;
  }
}
