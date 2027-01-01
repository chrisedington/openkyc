import { Building2, Check, Download, Loader2, RotateCw, UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatLocalDay } from '../../lib/time.ts';
import { CaseStateChip, RiskBadge, SubjectBadge } from '../StatusChip.tsx';
import { hasConfirmedSanctions, secondReviewReasonsFor, type CaseAbilities } from './abilities.ts';
import { DecisionComposer, type ComposerMode } from './DecisionComposer.tsx';
import { StateBanner } from './StateBanner.tsx';
import type { CaseDetailPayload } from './types.ts';
import type { NameOf } from './use-team.ts';

const ACTION_TONE = {
  plain: 'border border-border bg-white text-ink-700 hover:bg-ink-50 aria-expanded:bg-ink-100',
  danger:
    'border border-border bg-white text-declined hover:bg-declined-soft/60 aria-expanded:border-declined/40 aria-expanded:bg-declined-soft/60',
  primary: 'bg-ink-950 text-white hover:bg-ink-800 aria-expanded:bg-ink-800',
} as const;

export function ActionButtons({
  abilities,
  placement = 'header',
  active = null,
  disabled = false,
  onCompose,
}: {
  abilities: CaseAbilities;
  /** The header's buttons; the sticky bar's smaller copy; or the phone's bottom bar. */
  placement?: 'header' | 'sticky' | 'dock';
  /** The decision being written, so its button reads as open. */
  active?: ComposerMode | null;
  /** While a decision is on its way, no other can be started. */
  disabled?: boolean;
  onCompose: (mode: ComposerMode) => void;
}) {
  const size = placement === 'sticky' ? 'px-2.5 py-1 text-[12.5px]' : 'px-3 py-1.5 text-[13px]';
  const suffix = placement === 'header' ? '' : `-${placement}`;
  const action = (
    mode: ComposerMode,
    testId: string,
    tone: keyof typeof ACTION_TONE,
    label: ReactNode,
    title?: string,
  ) => (
    <button
      type="button"
      title={title}
      onClick={() => onCompose(mode)}
      disabled={disabled}
      aria-expanded={active === mode}
      data-testid={`${testId}${suffix}`}
      className={`btn-press flex items-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${ACTION_TONE[tone]} ${size}`}
    >
      {label}
    </button>
  );
  if (abilities.secondApprove) {
    return (
      <div className="flex items-center gap-2">
        {action('second_disagree', 'second-approval-disagree', 'plain', 'Return')}
        {action(
          'second_confirm',
          'second-approval-confirm',
          'primary',
          <>
            <Check size={14} strokeWidth={2.25} aria-hidden /> Confirm
          </>,
        )}
      </div>
    );
  }
  if (!abilities.decide) return null;
  return (
    <div className="flex items-center gap-2">
      {abilities.requestable.length > 0 &&
        action(
          'request_info',
          'request-info-button',
          'plain',
          'Request info',
          'Ask the applicant for more (R)',
        )}
      {action('decline', 'decline-case-button', 'danger', 'Decline', 'Decline (D)')}
      {action(
        'approve',
        'approve-case-button',
        'primary',
        <>
          <Check size={14} strokeWidth={2.25} aria-hidden /> Approve
        </>,
        'Approve (A)',
      )}
    </div>
  );
}

const QUIET_ACTION =
  'btn-press flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 aria-expanded:bg-ink-100 disabled:opacity-50';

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
  nameOf,
}: {
  data: CaseDetailPayload;
  abilities: CaseAbilities;
  composing: ComposerMode | null;
  exporting: boolean;
  onCompose: (mode: ComposerMode | null) => void;
  onComposed: (mode: ComposerMode) => Promise<void> | void;
  onStale: () => void;
  onExport: () => void;
  userId: string | undefined;
  nameOf: NameOf;
}) {
  const { case: c, subject } = data;
  // Erasure removes the recommendation but keeps the checks, so the checks say it was assessed.
  const assessed = data.checks.length > 0;
  // A decision on its way holds every other action on the case until it lands.
  const [deciding, setDeciding] = useState(false);
  // Each decision keeps what was written for it while the reviewer looks at another.
  const [drafts, setDrafts] = useState<Partial<Record<ComposerMode, string>>>({});

  return (
    <div className="border-b border-border bg-white px-4 pt-5 pb-4 sm:px-6">
      <div className="mx-auto max-w-6xl">
        {c.externalSource && (
          <p
            className="mb-3 rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-600"
            data-testid="case-external-source"
          >
            Copied from {c.externalSource}. Decisions are managed there.
          </p>
        )}
        {c.dataRemovedAt && (
          <div
            className="mb-3 rounded-lg bg-ink-50 px-3.5 py-2 text-[13px] text-ink-600"
            data-testid="case-subject-erased"
          >
            What this case held about the {c.subjectType === 'business' ? 'business' : 'person'} was removed
            on {formatLocalDay(c.dataRemovedAt)}. The outcome, the checks’ results, decisions, notes and the
            audit log remain.
          </div>
        )}
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700"
            aria-hidden
          >
            {c.subjectType === 'business' ? <Building2 size={20} /> : <UserRound size={20} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <h1
                className="max-w-full text-[19px] leading-snug font-semibold tracking-tight break-words text-ink-950"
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
          <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-2 sm:w-auto sm:justify-end">
            <div className="-ml-2.5 flex flex-wrap items-center sm:ml-0">
              <button
                type="button"
                onClick={onExport}
                disabled={exporting}
                aria-busy={exporting}
                title="Download everything on this case as one file"
                data-testid="export-case-button"
                className={QUIET_ACTION}
              >
                {exporting ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <Download size={13} aria-hidden />
                )}
                {exporting ? 'Exporting…' : 'Export'}
              </button>
              {abilities.rerun && (
                <button
                  type="button"
                  onClick={() => onCompose('rerun')}
                  disabled={deciding}
                  aria-expanded={composing === 'rerun'}
                  data-testid="rerun-case-button"
                  className={QUIET_ACTION}
                >
                  <RotateCw size={13} aria-hidden /> Run checks again
                </button>
              )}
              {abilities.withdraw && (
                <button
                  type="button"
                  onClick={() => onCompose('withdraw')}
                  disabled={deciding}
                  aria-expanded={composing === 'withdraw'}
                  data-testid="withdraw-case-button"
                  className={QUIET_ACTION}
                >
                  Withdraw
                </button>
              )}
            </div>
            <div className="ml-auto">
              <ActionButtons
                abilities={abilities}
                active={composing}
                disabled={deciding}
                onCompose={onCompose}
              />
            </div>
          </div>
        </div>

        <StateBanner data={data} abilities={abilities} userId={userId} nameOf={nameOf} />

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
            draft={drafts[composing]}
            onDraft={(text) => setDrafts((prev) => ({ ...prev, [composing]: text }))}
            onDone={async (mode) => {
              await onComposed(mode);
              setDrafts({});
            }}
            onBusy={setDeciding}
            onCancel={() => onCompose(null)}
            onStale={onStale}
          />
        )}
      </div>
    </div>
  );
}
