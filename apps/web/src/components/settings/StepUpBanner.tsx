import { Loader2, Lock, LockOpen } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, confirmIdentity } from '../../lib/api.ts';
import { PasswordField } from '../auth/fields.tsx';
import { SignInAgainButton } from '../SignInAgainButton.tsx';
import { BTN_PRIMARY } from './ui.tsx';

/** How long the server takes a confirmation for. */
const WINDOW_MS = 5 * 60 * 1000;
/** How often the banner looks at the clock: often enough for a count in minutes. */
const TICK_MS = 5_000;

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
 * When a confirmation the server just gave runs out, by this browser's clock. The server's own time
 * is used only as far as it agrees: a clock that runs ahead or behind must not stretch the window
 * past the five minutes the server allows.
 */
function untilFrom(expiresAt: string): number {
  const left = Date.parse(expiresAt) - Date.now();
  return Date.now() + (left > 0 && left <= WINDOW_MS ? left : WINDOW_MS);
}

/** "4 minutes", "under a minute": the time left, to the minute. */
function timeLeft(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return minutes <= 1 ? 'under a minute' : `${minutes} minutes`;
}

/**
 * Confirms the signed-in person before sensitive changes, for five minutes. A password confirms it;
 * so does a sign-in from the last five minutes, for people without a password and for those who
 * have forgotten theirs. When that sign-in is older, the banner offers to sign in again.
 *
 * The banner keeps its own clock, so it never says "unlocked" after the five minutes: it asks again
 * as they end, and tells the page through `onExpired`.
 */
export function StepUpBanner({
  keepEditorOpen = false,
  active,
  hasPassword,
  onConfirmed,
  onExpired,
}: {
  keepEditorOpen?: boolean;
  active: boolean;
  hasPassword: boolean;
  onConfirmed: () => void;
  /** The five minutes ran out while the page was open. */
  onExpired?: () => void;
}) {
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ message: string; signInAgain: boolean } | null>(null);
  // When the confirmation in force ends. One made before this page opened has no time the browser
  // knows, only that it cannot last longer than five minutes from now: `exact` is false for it.
  const [confirmed, setConfirmed] = useState<{ until: number; exact: boolean } | null>(() =>
    active ? { until: Date.now() + WINDOW_MS, exact: false } : null,
  );
  const [now, setNow] = useState(() => Date.now());
  const [ranOut, setRanOut] = useState(false);
  // A page that takes the confirmation away, such as after a refusal, takes the clock with it.
  if (!active && confirmed) setConfirmed(null);

  const until = confirmed?.until ?? null;
  const unlocked = active && until !== null && now < until;

  useEffect(() => {
    if (until === null) return;
    const look = () => {
      const at = Date.now();
      setNow(at);
      if (at < until) return;
      setRanOut(true);
      onExpired?.();
    };
    const timer = window.setInterval(look, TICK_MS);
    // A laptop that slept, or a tab left in the background, catches up as it comes back.
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [until, onExpired]);

  const confirm = async (withPassword: string | null) => {
    setPending(true);
    setError(null);
    try {
      const { expiresAt } = await confirmIdentity(withPassword);
      setPassword('');
      setRanOut(false);
      setNow(Date.now());
      setConfirmed({ until: untilFrom(expiresAt), exact: true });
      onConfirmed();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { message: e.message, signInAgain: e.code === 'sign_in_again' }
          : {
              message: 'We could not confirm it is you. Check your connection and try again.',
              signInAgain: false,
            },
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
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-2.5">
          <span
            className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg ${
              unlocked ? 'bg-approved-soft text-approved' : 'bg-review-soft text-review'
            }`}
          >
            {unlocked ? <LockOpen size={14} aria-hidden /> : <Lock size={14} aria-hidden />}
          </span>
          <div className="min-w-0">
            <p className="font-medium text-ink-950" data-testid={unlocked ? 'step-up-unlocked' : undefined}>
              {unlocked ? 'Sensitive changes are unlocked' : 'Confirm it is you for sensitive changes'}
            </p>
            <p className="body-pretty text-[12px] leading-relaxed text-ink-500">
              {unlocked ? (
                <>
                  For{' '}
                  <span className="tabular" data-testid="step-up-time-left">
                    {confirmed?.exact && until !== null
                      ? `the next ${timeLeft(until - now)}`
                      : 'a few minutes'}
                  </span>
                  : publishing verification rules and flows, workspace settings, keys, webhooks and the team.
                </>
              ) : (
                <>
                  {ranOut && (
                    <span role="status" className="font-medium text-ink-700" data-testid="step-up-ran-out">
                      The five minutes ran out.{' '}
                    </span>
                  )}
                  Needed to publish verification rules and flows, change workspace settings, and manage keys,
                  webhooks and the team.
                  {!hasPassword && ' Your sign-in from the last five minutes confirms it is you.'}
                </>
              )}
            </p>
          </div>
        </div>
        {!unlocked && (
          <div className="w-full sm:w-auto">
            <form onSubmit={submit} className="flex items-end gap-2">
              {hasPassword && (
                <div className="min-w-0 flex-1 sm:w-60 sm:flex-none">
                  <PasswordField
                    label="Current password"
                    testId="step-up-password-input"
                    name="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={pending || (hasPassword && password.length === 0)}
                aria-busy={pending}
                data-testid="step-up-confirm-button"
                className={`${BTN_PRIMARY} ${hasPassword ? '' : 'w-full sm:w-auto'}`}
              >
                {pending && <Loader2 size={14} className="animate-spin" aria-hidden />}
                {pending ? 'Confirming…' : hasPassword ? 'Confirm' : 'Confirm with my sign-in'}
              </button>
            </form>
            {hasPassword && (
              <button
                type="button"
                onClick={() => void confirm(null)}
                disabled={pending}
                data-testid="step-up-recent-sign-in"
                className="mt-2 text-left text-[12px] font-medium text-ink-600 underline-offset-2 hover:text-ink-950 hover:underline disabled:opacity-50"
              >
                Forgot it? Use a sign-in from the last five minutes instead.
              </button>
            )}
          </div>
        )}
      </div>
      {error && (
        <div
          role="alert"
          data-testid="step-up-error"
          className="fade-in flex flex-wrap items-center justify-between gap-3 rounded-xl bg-declined-soft px-3 py-2 text-[13px] text-declined"
        >
          <span>
            {error.signInAgain && keepEditorOpen
              ? 'Sign in again in a new tab, then return here to confirm. Your edits will stay here.'
              : error.message}
          </span>
          {error.signInAgain && (
            <SignInAgainButton
              newTab={keepEditorOpen}
              testId="step-up-sign-in-again"
              className="btn-press rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800"
            />
          )}
        </div>
      )}
    </div>
  );
}
