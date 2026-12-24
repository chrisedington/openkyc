import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { EraseSubjectResponse, SubjectListItem } from '@openkyc/core/browser';
import { ApiError, apiFetch, confirmIdentity } from '../lib/api.ts';
import { plural } from '../lib/text.ts';
import { SignInAgainButton } from './SignInAgainButton.tsx';

/**
 * The inline form that erases a person's or business's data. It says what goes and what stays
 * before anyone confirms, and confirms the admin's identity in the same step when needed.
 */
export function EraseSubjectForm({
  subject,
  identityConfirmed,
  hasPassword,
  onIdentityChange,
  onErased,
  onCancel,
}: {
  subject: SubjectListItem;
  identityConfirmed: boolean;
  hasPassword: boolean;
  /** The admin confirmed who they are, or the five-minute confirmation ran out. */
  onIdentityChange: (confirmed: boolean) => void;
  onErased: (result: EraseSubjectResponse) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; signInAgain: boolean } | null>(null);
  const askPassword = !identityConfirmed && hasPassword;
  const ready = reason.trim().length >= 3 && (!askPassword || password.length > 0);

  if (subject.openCaseCount > 0) {
    return (
      <div className="flex flex-wrap items-center gap-3" data-testid="erase-blocked">
        <p className="flex w-full items-start gap-2 text-[13px] text-ink-700 sm:w-auto sm:min-w-0 sm:flex-1">
          <AlertTriangle size={16} className="mt-px shrink-0 text-review" aria-hidden />
          <span>
            {subject.displayName} has {plural(subject.openCaseCount, 'open case', 'open cases')}. Withdraw or
            decide {subject.openCaseCount === 1 ? 'it' : 'them'} before erasing.
          </span>
        </p>
        <Link
          to={`/cases?subject=${encodeURIComponent(subject.id)}`}
          data-testid="erase-view-cases"
          className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-ink-800"
        >
          {subject.caseCount === 1 ? 'View the case' : 'View their cases'}
        </Link>
        <button
          type="button"
          onClick={onCancel}
          data-testid="erase-cancel"
          className="btn-press rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100"
        >
          Close
        </button>
      </div>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    setError(null);
    try {
      if (!identityConfirmed) {
        await confirmIdentity(hasPassword ? password : null);
        onIdentityChange(true);
      }
      onErased(
        await apiFetch<EraseSubjectResponse>(`/api/v1/subjects/${subject.id}/erase`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason.trim() }),
        }),
      );
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') {
        // The confirmation is good for five minutes; ask again rather than fail.
        onIdentityChange(false);
        setPassword('');
        setError({
          message: hasPassword
            ? 'Your confirmation ran out. Enter your password again.'
            : 'Your confirmation ran out. Sign in again to confirm it is you.',
          signInAgain: !hasPassword,
        });
      } else if (e instanceof ApiError) {
        setError({ message: e.message, signInAgain: e.code === 'sign_in_again' });
      } else {
        setError({
          message: 'Erasing did not finish. Try again: it carries on from where it stopped.',
          signInAgain: false,
        });
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => e.key === 'Escape' && !pending && onCancel()}
      className="fade-in space-y-3"
      data-testid="erase-form"
    >
      <div>
        <p className="font-medium text-ink-950">Erase {subject.displayName}’s data</p>
        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-600">
          Removes the photos and documents, everything read from them, screening and device details,
          questionnaire answers and the investigation’s notes from{' '}
          {subject.caseCount === 1 ? 'its case' : `all ${plural(subject.caseCount, 'case', 'cases')}`}. Each
          case’s outcome, the checks’ results, reviewers’ notes and the audit log stay.{' '}
          <span className="font-medium text-declined">This cannot be undone.</span>
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[16rem] flex-1 text-[12px] font-medium text-ink-600">
          Reason
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            placeholder="The person asked us to delete their data."
            data-testid="erase-reason-input"
            className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-1.5 text-[13px] font-normal text-ink-950 placeholder:text-ink-500"
          />
        </label>
        {askPassword && (
          <label className="w-48 text-[12px] font-medium text-ink-600">
            Your password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              data-testid="erase-password-input"
              className="mt-1 block w-full rounded-lg border border-border bg-white px-3 py-1.5 text-[13px] font-normal text-ink-950"
            />
          </label>
        )}
        <button
          type="submit"
          disabled={!ready || pending}
          aria-busy={pending}
          data-testid="erase-confirm-button"
          className="btn-press inline-flex items-center gap-1.5 rounded-lg bg-declined px-3 py-1.5 text-[12.5px] font-medium text-white hover:brightness-95 disabled:opacity-40"
        >
          {pending && <Loader2 size={13} className="animate-spin" aria-hidden />}
          {pending ? 'Erasing…' : 'Erase permanently'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          data-testid="erase-cancel"
          className="btn-press rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-100 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
      {!identityConfirmed && !hasPassword && (
        <p className="text-[12px] text-ink-500">
          Your sign-in from the last five minutes confirms it is you. If it is older, sign in again first.
        </p>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-3" role="alert" data-testid="erase-error">
          <p className="text-[13px] text-declined">{error.message}</p>
          {error.signInAgain && (
            <SignInAgainButton
              testId="erase-sign-in-again"
              className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
            />
          )}
        </div>
      )}
    </form>
  );
}
