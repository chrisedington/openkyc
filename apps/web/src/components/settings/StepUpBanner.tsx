import { Lock } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { ApiError, confirmIdentity } from '../../lib/api.ts';

/**
 * Brings the banner into view and focuses its first control: the password box, or for someone
 * without a password, the button that confirms with their sign-in.
 */
export function focusStepUp() {
  const control = document.querySelector<HTMLElement>(
    '[data-testid="step-up-password-input"], [data-testid="step-up-confirm-button"]',
  );
  control?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  control?.focus({ preventScroll: true });
}

/**
 * Confirms the signed-in person before sensitive changes, for five minutes. A password confirms it;
 * so does a sign-in from the last five minutes, for people without a password and for those who
 * have forgotten theirs. When that sign-in is older, the banner offers to sign in again.
 */
export function StepUpBanner({
  active,
  hasPassword,
  onConfirmed,
}: {
  active: boolean;
  hasPassword: boolean;
  onConfirmed: () => void;
}) {
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; signInAgain: boolean } | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const confirm = async (withPassword: string | null) => {
    setPending(true);
    setError(null);
    try {
      await confirmIdentity(withPassword);
      setPassword('');
      onConfirmed();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { message: e.message, signInAgain: e.code === 'sign_in_again' }
          : { message: 'Confirmation failed. Try again.', signInAgain: false },
      );
    } finally {
      setPending(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void confirm(hasPassword ? password : null);
  };

  return (
    <div className="surface-card space-y-3 p-4" data-testid="step-up-banner">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Lock size={16} className={`shrink-0 ${active ? 'text-approved' : 'text-review'}`} />
          <div>
            <p className="font-medium text-ink-950" data-testid={active ? 'step-up-unlocked' : undefined}>
              {active
                ? 'Sensitive actions unlocked (5-minute window)'
                : 'Confirm identity for sensitive changes'}
            </p>
            <p className="text-[12px] text-ink-500">
              Needed to change how the workspace presents itself, create API keys and webhooks, and manage the
              team.
              {!active && !hasPassword && ' Your sign-in from the last five minutes confirms it is you.'}
            </p>
          </div>
        </div>
        {!active && (
          <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
            {hasPassword && (
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Current password"
                aria-label="Current password"
                autoComplete="current-password"
                data-testid="step-up-password-input"
                className="rounded-lg border border-border px-3 py-1.5 text-[13px]"
              />
            )}
            <button
              type="submit"
              disabled={pending || (hasPassword && password.length === 0)}
              data-testid="step-up-confirm-button"
              className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50"
            >
              {pending ? 'Confirming…' : hasPassword ? 'Confirm' : 'Confirm with my sign-in'}
            </button>
          </form>
        )}
      </div>
      {!active && hasPassword && (
        <button
          type="button"
          onClick={() => void confirm(null)}
          disabled={pending}
          data-testid="step-up-recent-sign-in"
          className="ml-[26px] text-left text-[12px] font-medium text-ink-600 underline-offset-2 hover:text-ink-950 hover:underline disabled:opacity-50"
        >
          Forgot your password? Confirm with a sign-in from the last five minutes instead.
        </button>
      )}
      {error && (
        <div
          role="alert"
          data-testid="step-up-error"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-declined-soft px-3 py-2 text-[13px] text-declined"
        >
          <span>{error.message}</span>
          {error.signInAgain && (
            <button
              type="button"
              data-testid="step-up-sign-in-again"
              // The session in use stays until a new sign-in replaces it, so someone whose code does
              // not arrive can still use the console.
              onClick={() =>
                navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
              }
              className="btn-press rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800"
            >
              Sign in again
            </button>
          )}
        </div>
      )}
    </div>
  );
}
