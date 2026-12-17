import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  RotateCw,
  UserRound,
  XCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DECLINE_REASON_COPY,
  requestableSteps,
  secondApprovalReasons,
  type RequestableStep,
  type DeclineReason,
  type RiskLevel,
} from '@openkyc/core/browser';
import { CaseStateChip, RiskBadge, SubjectBadge } from '../StatusChip.tsx';
import { DecisionComposer, type ComposerMode } from './DecisionComposer.tsx';
import { NextCase } from './NextCase.tsx';
import { NobodyElseConfirms, SecondApprovalReasons } from './SecondReviewerNote.tsx';
import { isClosed, type CaseDetailPayload } from './types.ts';

/** What the signed-in reviewer may do with the case as it stands. */
export interface CaseAbilities {
  decide: boolean;
  requestable: RequestableStep[];
  secondApprove: boolean;
  withdraw: boolean;
  /** An owner or admin may run the checks again on a case waiting in the queue. */
  rerun: boolean;
  /** The reviewer proposed the outcome a second reviewer must confirm. */
  ownProposal: boolean;
}

export function caseAbilities(
  data: CaseDetailPayload,
  userId: string | undefined,
  canAct: boolean,
  canConfirm: boolean,
  canManage: boolean,
) {
  const { state, firstReviewerUserId } = data.case;
  const ownProposal = state === 'awaiting_second_approval' && !!userId && firstReviewerUserId === userId;
  return {
    requestable: requestableSteps(data.case.workflowSnapshot),
    decide: canAct && (state === 'ready_for_review' || state === 'in_review'),
    secondApprove: canConfirm && state === 'awaiting_second_approval' && !ownProposal,
    withdraw: canAct && !isClosed(state),
    rerun: canManage && state === 'ready_for_review' && !data.case.dataRemovedAt,
    ownProposal,
  } satisfies CaseAbilities;
}

const hasConfirmedSanctions = (data: CaseDetailPayload) =>
  data.screeningMatches.some((m) => m.status === 'confirmed_match' && m.listCategory === 'sanctions');

/** Why this outcome on this case needs a second reviewer, by the same rules the server applies. */
function secondReviewReasonsFor(data: CaseDetailPayload, outcome: 'approved' | 'declined'): string[] {
  const c = data.case;
  return secondApprovalReasons(
    c.policySnapshot,
    outcome,
    c.riskLevel as RiskLevel,
    hasConfirmedSanctions(data),
    c.secondApprovalReasons,
  );
}

function DeclineReasonLine({ reason }: { reason: DeclineReason | null }) {
  if (!reason) return null;
  return (
    <p className="mt-0.5 text-ink-600" data-testid="case-decline-reason">
      The applicant can be told:{' '}
      <span className="font-medium text-ink-950">{DECLINE_REASON_COPY[reason].label}</span>
    </p>
  );
}

const STEP_LABELS: Record<string, string> = {
  id_document: 'identity document',
  liveness_selfie: 'selfie',
  proof_of_address: 'proof of address',
  corporate_documents: 'company documents',
  questionnaire: 'questionnaire',
};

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
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1 text-[13px]">{children}</div>
    </div>
  );
}

function StateBanner({
  data,
  abilities,
  userId,
}: {
  data: CaseDetailPayload;
  abilities: CaseAbilities;
  userId: string | undefined;
}) {
  const c = data.case;
  const lastDecision = data.decisions.at(-1);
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
              You asked them to redo: {c.requestedSteps.map((s) => STEP_LABELS[s] ?? s).join(', ')}.
              {c.rfiMessage ? ` Your message: “${c.rfiMessage}”` : ''}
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
    case 'awaiting_second_approval':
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
            lastDecision && <p className="mt-0.5 text-ink-600">“{lastDecision.reason}”</p>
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
    case 'approved':
    case 'declined':
    case 'withdrawn':
    case 'expired': {
      const ok = c.state === 'approved';
      // A withdrawal is not a decision: its reason is on the audit entry that closed the case.
      const closing =
        c.state === 'withdrawn'
          ? data.auditEvents.findLast((ev) => ev.action === 'case.withdrawn')
          : lastDecision;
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
            {closing ? ` · ${new Date(closing.createdAt).toLocaleString()}` : ''}
          </p>
          {closing?.reason && <p className="mt-0.5 text-ink-600">“{closing.reason}”</p>}
          {c.state === 'declined' && <DeclineReasonLine reason={c.declineReason} />}
          <NextCase currentId={c.id} />
        </Banner>
      );
    }
    default:
      return null;
  }
}

export function ActionButtons({
  abilities,
  placement = 'header',
  onCompose,
}: {
  abilities: CaseAbilities;
  /** The header's buttons; the sticky bar's smaller copy; or the phone's bottom bar. */
  placement?: 'header' | 'sticky' | 'dock';
  onCompose: (mode: ComposerMode) => void;
}) {
  const size = placement === 'sticky' ? 'px-2.5 py-1 text-[12.5px]' : 'px-3 py-1.5 text-[13px]';
  const suffix = placement === 'header' ? '' : `-${placement}`;
  if (abilities.secondApprove) {
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onCompose('second_disagree')}
          data-testid={`second-approval-disagree${suffix}`}
          className={`btn-press rounded-lg border border-border bg-white font-medium text-ink-700 hover:bg-ink-50 ${size}`}
        >
          Return
        </button>
        <button
          type="button"
          onClick={() => onCompose('second_confirm')}
          data-testid={`second-approval-confirm${suffix}`}
          className={`btn-press rounded-lg bg-ink-950 font-medium text-white hover:bg-ink-800 ${size}`}
        >
          Confirm
        </button>
      </div>
    );
  }
  if (!abilities.decide) return null;
  return (
    <div className="flex items-center gap-2">
      {abilities.requestable.length > 0 && (
        <button
          type="button"
          title="Ask the applicant for more (R)"
          onClick={() => onCompose('request_info')}
          data-testid={`request-info-button${suffix}`}
          className={`btn-press rounded-lg border border-border bg-white font-medium text-ink-700 hover:bg-ink-50 ${size}`}
        >
          Request info
        </button>
      )}
      <button
        type="button"
        title="Decline (D)"
        onClick={() => onCompose('decline')}
        data-testid={`decline-case-button${suffix}`}
        className={`btn-press rounded-lg border border-border bg-white font-medium text-declined hover:bg-declined-soft/60 ${size}`}
      >
        Decline
      </button>
      <button
        type="button"
        title="Approve (A)"
        onClick={() => onCompose('approve')}
        data-testid={`approve-case-button${suffix}`}
        className={`btn-press flex items-center gap-1.5 rounded-lg bg-ink-950 font-medium text-white hover:bg-ink-800 ${size}`}
      >
        <Check size={14} strokeWidth={2.25} /> Approve
      </button>
    </div>
  );
}

export function CaseHeader({
  data,
  abilities,
  composing,
  exporting,
  onCompose,
  onComposed,
  onStale,
  onExport,
  userId,
}: {
  data: CaseDetailPayload;
  abilities: CaseAbilities;
  composing: ComposerMode | null;
  exporting: boolean;
  onCompose: (mode: ComposerMode | null) => void;
  onComposed: (mode: ComposerMode) => void;
  onStale: () => void;
  onExport: () => void;
  userId: string | undefined;
}) {
  const { case: c, subject } = data;
  // Erasure removes the recommendation but keeps the checks, so the checks say it was assessed.
  const assessed = data.checks.length > 0;

  return (
    <div className="border-b border-border bg-white px-4 pt-5 pb-4 sm:px-6">
      <div className="mx-auto max-w-6xl">
        {c.dataRemovedAt && (
          <div
            className="mb-3 rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-600"
            data-testid="case-subject-erased"
          >
            What this case held about the {c.subjectType === 'business' ? 'business' : 'person'} was removed
            on {new Date(c.dataRemovedAt).toLocaleDateString()}. The outcome, the checks’ results, decisions,
            notes and the audit log remain.
          </div>
        )}
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700">
            {c.subjectType === 'business' ? <Building2 size={20} /> : <UserRound size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                className="text-[19px] font-semibold tracking-tight text-ink-950"
                data-testid="case-subject-name"
              >
                {subject?.displayName ?? c.referenceCode}
              </h1>
              <SubjectBadge type={c.subjectType} />
              <CaseStateChip state={c.state} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-500">
              <RiskBadge level={c.riskLevel} score={c.riskScore} assessed={assessed} />
              {subject?.registrationNumber && (
                <span>
                  Company no. <span className="font-mono tabular">{subject.registrationNumber}</span>
                </span>
              )}
              {subject?.jurisdiction && <span>{subject.jurisdiction}</span>}
              <span className="font-mono">{c.referenceCode}</span>
              <span className="font-mono text-[12px]" data-testid="case-policy-version">
                {c.policySnapshot.slug} v{c.policySnapshot.version}
              </span>
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <button
              type="button"
              onClick={onExport}
              disabled={exporting}
              data-testid="export-case-button"
              className="btn-press flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100 disabled:opacity-50"
            >
              {exporting ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Export
            </button>
            {abilities.rerun && (
              <button
                type="button"
                onClick={() => onCompose('rerun')}
                data-testid="rerun-case-button"
                className="btn-press flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100"
              >
                <RotateCw size={13} /> Run checks again
              </button>
            )}
            {abilities.withdraw && (
              <button
                type="button"
                onClick={() => onCompose('withdraw')}
                data-testid="withdraw-case-button"
                className="btn-press rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100"
              >
                Withdraw
              </button>
            )}
            <ActionButtons abilities={abilities} onCompose={onCompose} />
          </div>
        </div>

        <StateBanner data={data} abilities={abilities} userId={userId} />

        {composing && (
          <DecisionComposer
            key={composing}
            caseId={c.id}
            mode={composing}
            subjectType={c.subjectType}
            stepChoices={abilities.requestable}
            sanctionsMatch={hasConfirmedSanctions(data)}
            secondReviewReasons={
              composing === 'approve' || composing === 'decline'
                ? secondReviewReasonsFor(data, composing === 'approve' ? 'approved' : 'declined')
                : []
            }
            userId={userId}
            onDone={onComposed}
            onCancel={() => onCompose(null)}
            onStale={onStale}
          />
        )}
      </div>
    </div>
  );
}
