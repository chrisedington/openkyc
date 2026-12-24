import { useState, type FormEvent } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { SANCTIONS_DECLINE_REASON, type DeclineReason, type RequestableStep } from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { DeclineReasonPicker } from './DeclineReasonPicker.tsx';
import { SecondReviewerNote } from './SecondReviewerNote.tsx';

export type ComposerMode =
  'approve' | 'decline' | 'request_info' | 'withdraw' | 'second_confirm' | 'second_disagree' | 'rerun';

/** What each step an applicant can be asked to redo is called, wherever one is named. */
export const REQUEST_STEP_LABEL: Record<RequestableStep, string> = {
  id_document: 'Identity document',
  liveness_selfie: 'Selfie',
  proof_of_address: 'Proof of address',
  corporate_documents: 'Company documents',
  questionnaire: 'Questionnaire',
};

const MODES: Record<
  ComposerMode,
  { title: string; hint: string; label: string; confirm: string; danger: boolean; optional?: boolean }
> = {
  approve: {
    title: 'Approve this case',
    hint: 'Your reason is kept with the decision and in the audit log.',
    label: 'Reason',
    confirm: 'Approve',
    danger: false,
  },
  decline: {
    title: 'Decline this case',
    hint: 'Pick what the applicant can be told, then write the full reason for your team and the audit log.',
    label: 'Reason for the record',
    confirm: 'Decline',
    danger: true,
  },
  request_info: {
    title: 'Ask the applicant for more',
    hint: 'They see your message and redo only the steps you tick. Everything else stays as it is.',
    label: 'Message to the applicant',
    confirm: 'Send request',
    danger: false,
  },
  withdraw: {
    title: 'Withdraw this case',
    hint: 'Stops the case and disables the applicant’s link. Nothing is erased.',
    label: 'Reason',
    confirm: 'Withdraw',
    danger: true,
  },
  second_confirm: {
    title: 'Confirm the decision',
    hint: 'You are the second reviewer. A reason is optional.',
    label: 'Reason (optional)',
    confirm: 'Confirm decision',
    danger: false,
    optional: true,
  },
  second_disagree: {
    title: 'Return the case for review',
    hint: 'Say what needs another look. The first reviewer sees it.',
    label: 'Reason',
    confirm: 'Return for review',
    danger: true,
  },
  rerun: {
    title: 'Run the checks again',
    hint: 'The identity photos are read again and every check runs with the providers set up now, as for a fresh submission. The results replace these, and the case comes back to the queue for a person. Matches someone reviewed stay unless their list entry has changed.',
    label: 'Reason (optional)',
    confirm: 'Run the checks again',
    danger: false,
    optional: true,
  },
};

function request(
  caseId: string,
  mode: ComposerMode,
  reason: string,
  steps: string[],
  declineReason: DeclineReason | null,
) {
  const post = (path: string, body: unknown) =>
    apiFetch(`/api/v1/cases/${caseId}/${path}`, { method: 'POST', body: JSON.stringify(body) });
  switch (mode) {
    case 'approve':
      return post('decide', { outcome: 'approved', reason });
    case 'decline':
      return post('decide', { outcome: 'declined', reason, declineReason });
    case 'request_info':
      return post('request-info', { reason, requestedSteps: steps });
    case 'withdraw':
      return post('withdraw', { reason });
    case 'second_confirm':
      return post('second-approval', { action: 'confirmed', ...(reason ? { reason } : {}) });
    case 'second_disagree':
      return post('second-approval', { action: 'disagreed', reason });
    case 'rerun':
      return post('rerun', reason ? { reason } : {});
  }
}

/**
 * Where a reviewer writes down a decision, under the case header rather than in a dialog, so the
 * case stays in view while they write.
 */
export function DecisionComposer({
  caseId,
  mode,
  subjectType,
  stepChoices,
  sanctionsMatch,
  secondReviewReasons,
  userId,
  draft = '',
  onDraft,
  onDone,
  onBusy,
  onCancel,
  onStale,
}: {
  caseId: string;
  mode: ComposerMode;
  subjectType: 'person' | 'business';
  stepChoices: RequestableStep[];
  /** The case has a confirmed sanctions match, so a decline gives only the general reason. */
  sanctionsMatch: boolean;
  /** Why this decision needs a second reviewer; empty when it does not. */
  secondReviewReasons: string[];
  userId: string | undefined;
  /** What was written for this decision before the reviewer looked at another, so it is not lost. */
  draft?: string;
  onDraft?: (text: string) => void;
  /** The decision went through. The composer stays busy until this settles, so the page can catch up first. */
  onDone: (mode: ComposerMode) => Promise<void> | void;
  /** Whether a decision is on its way, for the page to hold its other actions until it lands. */
  onBusy?: (busy: boolean) => void;
  onCancel: () => void;
  /** The case moved on without this page (409): reload it so the header shows where it is. */
  onStale: () => void;
}) {
  const spec = MODES[mode];
  const [reason, setReason] = useState(draft);
  const [steps, setSteps] = useState(() => stepChoices.slice(0, 1));
  const [pickedReason, setPickedReason] = useState<DeclineReason | null>(null);
  // A match confirmed while the composer is open leaves only the general reason.
  const declineReason = sanctionsMatch ? SANCTIONS_DECLINE_REASON : pickedReason;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const ready =
    (spec.optional || reason.trim().length >= 3) &&
    (mode !== 'request_info' || steps.length > 0) &&
    (mode !== 'decline' || declineReason !== null);
  // What the button still waits for, so a greyed button is never a puzzle.
  const missing =
    mode === 'request_info' && steps.length === 0
      ? 'Tick at least one step.'
      : mode === 'decline' && declineReason === null
        ? 'Pick what the applicant can be told.'
        : !spec.optional && reason.trim().length < 3
          ? mode === 'request_info'
            ? 'Write the message.'
            : 'Write a reason.'
          : '';

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    onBusy?.(true);
    setError('');
    try {
      await request(caseId, mode, reason.trim(), steps, declineReason);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      if (e instanceof ApiError && e.status === 409) onStale();
      setPending(false);
      onBusy?.(false);
      return;
    }
    // It is recorded. The composer stays busy while the page reads the case again, so the header
    // never offers the same decision twice.
    await onDone(mode);
    setPending(false);
    onBusy?.(false);
  };

  // A decision on its way cannot be called back, so nothing here pretends to cancel it.
  const cancel = () => {
    if (!pending) onCancel();
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') cancel();
        if (e.key !== 'Enter') return;
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          void submit();
        } else if (e.target instanceof HTMLInputElement) {
          // Enter on a choice would send the form. Only its button, or ⌘↵, confirms a decision.
          e.preventDefault();
        }
      }}
      aria-busy={pending}
      className={`fade-in mt-4 rounded-xl border p-4 ${spec.danger ? 'border-declined/25 bg-declined-soft/30' : 'border-border bg-ink-50/60'}`}
      data-testid="decision-composer"
      data-mode={mode}
    >
      <p className="font-medium text-ink-950">{spec.title}</p>
      <p className="mt-0.5 text-[12.5px] text-ink-500">{spec.hint}</p>
      {secondReviewReasons.length > 0 && <SecondReviewerNote reasons={secondReviewReasons} userId={userId} />}

      {mode === 'request_info' && (
        <fieldset className="mt-3 flex flex-wrap gap-2">
          <legend className="sr-only">Steps to redo</legend>
          {stepChoices.map((id) => {
            const on = steps.includes(id);
            return (
              <label
                key={id}
                className={`btn-press flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink-950/30 ${
                  on
                    ? 'border-ink-950 bg-ink-950 text-white'
                    : 'border-border bg-white text-ink-700 hover:border-ink-300'
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  data-testid={`rfi-step-${id}`}
                  onChange={(e) =>
                    setSteps((prev) => (e.target.checked ? [...prev, id] : prev.filter((s) => s !== id)))
                  }
                />
                {on && <Check size={12} strokeWidth={2.5} aria-hidden />}
                {REQUEST_STEP_LABEL[id]}
              </label>
            );
          })}
        </fieldset>
      )}

      {mode === 'decline' && (
        <DeclineReasonPicker
          subjectType={subjectType}
          sanctionsMatch={sanctionsMatch}
          value={declineReason}
          onChange={setPickedReason}
        />
      )}

      <label className="mt-3 block text-[12px] font-medium text-ink-600">
        {spec.label}
        <textarea
          autoFocus={mode !== 'decline'}
          rows={2}
          value={reason}
          maxLength={1000}
          onChange={(e) => {
            setReason(e.target.value);
            onDraft?.(e.target.value);
          }}
          data-testid="decision-reason-input"
          className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] font-normal text-ink-950 transition-colors hover:border-ink-300 focus:border-ink-400"
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={!ready || pending}
          aria-busy={pending}
          data-testid="confirm-decision-button"
          className={`btn-press inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors disabled:opacity-40 ${
            spec.danger ? 'bg-declined enabled:hover:brightness-95' : 'bg-ink-950 enabled:hover:bg-ink-800'
          }`}
        >
          {pending && <Loader2 size={13} className="animate-spin" aria-hidden />}
          {spec.confirm}
        </button>
        <button
          type="button"
          onClick={cancel}
          disabled={pending}
          data-testid="cancel-decision-button"
          className="btn-press rounded-lg px-3 py-1.5 text-[13px] font-medium text-ink-600 hover:bg-ink-100 disabled:opacity-50"
        >
          Cancel
        </button>
        {missing && !pending && (
          <span className="text-[12px] text-ink-500" data-testid="decision-missing">
            {missing}
          </span>
        )}
        <span className="ml-auto hidden text-[11.5px] text-ink-500 sm:inline">
          ⌘↵ to confirm · Esc to cancel
        </span>
      </div>
      {error && (
        <p className="mt-2 text-[13px] text-declined" role="alert" data-testid="decision-error">
          {error}
        </p>
      )}
    </form>
  );
}
