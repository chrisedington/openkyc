import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { SANCTIONS_DECLINE_REASON, type DeclineReason } from '@openkyc/core/browser';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { DeclineReasonPicker } from './DeclineReasonPicker.tsx';
import { SecondReviewerNote } from './SecondReviewerNote.tsx';

export type ComposerMode =
  'approve' | 'decline' | 'request_info' | 'withdraw' | 'second_confirm' | 'second_disagree' | 'rerun';

const RFI_STEPS = [
  ['id_document', 'Identity document'],
  ['liveness_selfie', 'Selfie'],
  ['proof_of_address', 'Proof of address'],
  ['corporate_documents', 'Company documents'],
  ['questionnaire', 'Questionnaire'],
] as const;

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
  sanctionsMatch,
  secondReviewReasons,
  userId,
  onDone,
  onCancel,
  onStale,
}: {
  caseId: string;
  mode: ComposerMode;
  subjectType: 'person' | 'business';
  /** The case has a confirmed sanctions match, so a decline gives only the general reason. */
  sanctionsMatch: boolean;
  /** Why this decision needs a second reviewer; empty when it does not. */
  secondReviewReasons: string[];
  userId: string | undefined;
  onDone: (mode: ComposerMode) => void;
  onCancel: () => void;
  /** The case moved on without this page (409): reload it so the header shows where it is. */
  onStale: () => void;
}) {
  const spec = MODES[mode];
  const [reason, setReason] = useState('');
  const [steps, setSteps] = useState<string[]>(
    subjectType === 'business' ? ['corporate_documents'] : ['id_document'],
  );
  const [pickedReason, setPickedReason] = useState<DeclineReason | null>(null);
  // A match confirmed while the composer is open leaves only the general reason.
  const declineReason = sanctionsMatch ? SANCTIONS_DECLINE_REASON : pickedReason;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const ready =
    (spec.optional || reason.trim().length >= 3) &&
    (mode !== 'request_info' || steps.length > 0) &&
    (mode !== 'decline' || declineReason !== null);
  const stepChoices = RFI_STEPS.filter(([id]) =>
    subjectType === 'business' ? id !== 'liveness_selfie' : id !== 'corporate_documents',
  );

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    setError('');
    try {
      await request(caseId, mode, reason.trim(), steps, declineReason);
      onDone(mode);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      if (e instanceof ApiError && e.status === 409) onStale();
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit();
      }}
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
          {stepChoices.map(([id, label]) => {
            const on = steps.includes(id);
            return (
              <label
                key={id}
                className={`btn-press flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] ${
                  on ? 'border-ink-950 bg-ink-950 text-white' : 'border-border bg-white text-ink-700'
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
                {label}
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
          onChange={(e) => setReason(e.target.value)}
          data-testid="decision-reason-input"
          className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px] font-normal text-ink-950"
        />
      </label>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={!ready || pending}
          data-testid="confirm-decision-button"
          className={`btn-press inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-white disabled:opacity-40 ${
            spec.danger ? 'bg-declined' : 'bg-ink-950'
          }`}
        >
          {pending && <Loader2 size={13} className="animate-spin" />}
          {spec.confirm}
        </button>
        <button
          type="button"
          onClick={onCancel}
          data-testid="cancel-decision-button"
          className="btn-press rounded-lg px-3 py-1.5 text-[13px] font-medium text-ink-600 hover:bg-ink-100"
        >
          Cancel
        </button>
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
