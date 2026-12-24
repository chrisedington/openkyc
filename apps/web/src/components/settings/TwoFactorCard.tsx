import { Loader2, Lock, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { authClient } from '../../lib/api.ts';
import { authProblem } from '../../lib/auth-errors.ts';
import { PasswordField } from '../auth/fields.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { RecoveryCodes } from './RecoveryCodes.tsx';
import { BTN_PRIMARY, BTN_QUIET, BTN_SECONDARY, InlineError, INPUT, LABEL, SettingsCard } from './ui.tsx';

const DANGER =
  'btn-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-[12.5px] font-medium text-declined enabled:hover:bg-declined-soft disabled:cursor-default disabled:opacity-50';

const Spinner = () => <Loader2 size={13} className="animate-spin" aria-hidden />;

/** What the server answers a change to the second factor until the person confirms it is them. */
const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

type Change = 'set-up' | 'new-codes' | 'turn-off';

const CHANGE: Record<Change, { asks: string; button: string; busy: string }> = {
  'set-up': { asks: 'Your password, to set up an authenticator app', button: 'Set up', busy: 'Setting up…' },
  'new-codes': {
    asks: 'Your password, to make new recovery codes',
    button: 'Make new codes',
    busy: 'Making codes…',
  },
  'turn-off': {
    asks: 'Your password, to turn the authenticator app off',
    button: 'Turn off',
    busy: 'Turning off…',
  },
};

type View =
  | { kind: 'idle' }
  | { kind: 'confirming'; change: Change }
  | { kind: 'scanning'; qr: string; secret: string; backupCodes: string[] }
  | { kind: 'new-codes'; backupCodes: string[] };

interface AuthError {
  code?: string | undefined;
  message?: string | undefined;
  status?: number | undefined;
}

/** Puts focus on an element as it appears, without scrolling the page or opening a keyboard. */
const focusOnArrival = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

const OFFLINE = 'The server could not be reached. Check your connection and try again.';

/**
 * An authenticator app as a second step after a password or an emailed code. Someone with a
 * password gives it for each change here; someone without one confirms it is them first, in the
 * banner above. Turning it on shows recovery codes once, and new ones can be made at any time.
 */
export function TwoFactorCard({
  enabled,
  hasPassword,
  usesGoogle,
  stepUpOk,
  onStepUpNeeded,
  onChanged,
}: {
  enabled: boolean;
  hasPassword: boolean;
  usesGoogle: boolean;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  onChanged: (message: string) => void;
}) {
  const [view, setView] = useState<View>({ kind: 'idle' });
  // What the last change did, while the account still shows what it was before. Once the account
  // shows it, the account is followed again, so a later change made elsewhere shows too.
  const [changed, setChanged] = useState<{ from: boolean; to: boolean } | null>(null);
  if (changed && enabled === changed.to) setChanged(null);
  const on = changed?.from === enabled ? changed.to : enabled;
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const codeId = useId();

  // Back from a step, focus returns to the card's first action rather than to the page.
  const firstAction = useRef<HTMLButtonElement>(null);
  const wasIdle = useRef(true);
  useEffect(() => {
    if (view.kind === 'idle' && !wasIdle.current) firstAction.current?.focus();
    wasIdle.current = view.kind === 'idle';
  }, [view.kind]);

  const back = () => {
    setView({ kind: 'idle' });
    setPassword('');
    setCode('');
    setError('');
  };

  const failed = (e: AuthError, fallback: string) => {
    if (e.code === STEP_UP_REQUIRED) {
      back();
      setError('Confirm it is you first, in the box above, then try again.');
      onStepUpNeeded();
      return;
    }
    setError(
      e.code === 'INVALID_PASSWORD'
        ? 'That password is not correct.'
        : (authProblem(e, fallback) ?? fallback),
    );
  };

  /** Runs one request, so the card never stays busy, and a dropped connection says so. */
  const attempt = async (request: () => Promise<void>) => {
    setPending(true);
    setError('');
    try {
      await request();
    } catch {
      setError(OFFLINE);
    } finally {
      setPending(false);
    }
  };

  const run = (change: Change, withPassword: string | null) =>
    attempt(async () => {
      const body = withPassword === null ? {} : { password: withPassword };
      if (change === 'set-up') {
        const { data, error: e } = await authClient.twoFactor.enable(body);
        if (e || !data || !('totpURI' in data))
          return failed(e ?? {}, 'The app could not be set up. Try again.');
        setView({
          kind: 'scanning',
          qr: await QRCode.toDataURL(data.totpURI, { width: 176, margin: 1 }),
          secret: new URL(data.totpURI).searchParams.get('secret') ?? '',
          backupCodes: data.backupCodes,
        });
      } else if (change === 'new-codes') {
        const { data, error: e } = await authClient.twoFactor.generateBackupCodes(body);
        if (e || !data) return failed(e ?? {}, 'New codes could not be made. Try again.');
        setView({ kind: 'new-codes', backupCodes: data.backupCodes });
      } else {
        const { error: e } = await authClient.twoFactor.disable(body);
        if (e) return failed(e, 'The app could not be turned off. Try again.');
        back();
        setChanged({ from: true, to: false });
        onChanged('The authenticator app is off. Sign-in no longer asks for it.');
      }
      setPassword('');
    });

  const ask = (change: Change) => {
    setError('');
    if (!hasPassword && !stepUpOk) {
      setError('Confirm it is you first, in the box above.');
      onStepUpNeeded();
    } else if (hasPassword || change === 'turn-off') {
      setView({ kind: 'confirming', change });
    } else {
      void run(change, null);
    }
  };

  const confirm = (event: FormEvent, change: Change) => {
    event.preventDefault();
    void run(change, hasPassword ? password : null);
  };

  const activate = (event: FormEvent) => {
    event.preventDefault();
    void attempt(async () => {
      const { error: e } = await authClient.twoFactor.verifyTotp({ code });
      if (e?.status === 401 || e?.code === 'INVALID_CODE') {
        setError(
          'That code is not right. Enter the 6 digits the app shows now: they change every 30 seconds.',
        );
      } else if (e) {
        const fallback = 'The app could not be turned on. Try again.';
        setError(authProblem(e, fallback) ?? fallback);
      } else {
        back();
        setChanged({ from: false, to: true });
        onChanged('The authenticator app is on. Sign-in asks for a code from it from now on.');
      }
    });
  };

  return (
    <SettingsCard
      icon={ShieldCheck}
      title="Authenticator app"
      description={
        <>
          {on
            ? 'Sign-in asks for a code from your authenticator app after your password or emailed code. If you lose the app, a recovery code stands in for it, once each.'
            : 'After your password or emailed code, sign-in also asks for a 6-digit code from an app such as 1Password, Google Authenticator or Microsoft Authenticator.'}{' '}
          {usesGoogle
            ? 'Signing in with a passkey or with Google skips it: each checks it is you on its own.'
            : 'Signing in with a passkey skips it: a passkey is already a second factor.'}
        </>
      }
      action={
        <StatusChip tone={on ? 'approved' : 'neutral'} size="xs" testId="two-factor-status">
          {on ? 'On' : 'Off'}
        </StatusChip>
      }
      testId="two-factor-card"
    >
      <div className="space-y-3 px-5 pb-5">
        {view.kind === 'scanning' ? (
          <form onSubmit={(event) => void activate(event)} className="space-y-4">
            <div className="space-y-3">
              <p
                ref={focusOnArrival}
                tabIndex={-1}
                className="text-[12.5px] font-medium text-ink-900 outline-none"
              >
                1. Scan the code with your authenticator app.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <img
                  src={view.qr}
                  alt="QR code to scan with your authenticator app"
                  className="size-40 shrink-0 rounded-lg border border-border p-1"
                />
                <div className="min-w-0 space-y-2 text-[12.5px] leading-relaxed text-ink-600">
                  <p>Can't scan it? Enter this key in the app instead:</p>
                  <code
                    className="block rounded-lg bg-ink-50 px-2.5 py-1.5 font-mono text-[12px] tracking-wide break-words text-ink-900 select-all"
                    data-testid="two-factor-secret"
                  >
                    {view.secret.match(/.{1,4}/g)?.join(' ')}
                  </code>
                </div>
              </div>
            </div>
            <RecoveryCodes
              codes={view.backupCodes}
              title="2. Save your recovery codes"
              note="Each one signs you in once if you lose the app. Keep them in a password manager or on paper: they are shown only now."
            />
            <div>
              <label htmlFor={codeId} className={LABEL}>
                3. Enter the 6 digits the app shows.
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input
                  id={codeId}
                  value={code}
                  // A code pasted as "123 456" keeps only its digits.
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  data-testid="two-factor-code-input"
                  className={`${INPUT} w-32 min-w-0 flex-1 font-mono tracking-[0.2em] sm:flex-none`}
                />
                <button
                  type="submit"
                  disabled={pending || code.length !== 6}
                  aria-busy={pending}
                  data-testid="two-factor-activate"
                  className={BTN_PRIMARY}
                >
                  {pending && <Spinner />}
                  {pending ? 'Checking…' : 'Turn on'}
                </button>
                <button
                  type="button"
                  onClick={back}
                  disabled={pending}
                  data-testid="two-factor-cancel"
                  className={`${BTN_QUIET} h-10`}
                >
                  Cancel
                </button>
              </div>
            </div>
          </form>
        ) : view.kind === 'new-codes' ? (
          <div className="space-y-3">
            <RecoveryCodes
              codes={view.backupCodes}
              title="Your new recovery codes"
              focusTitle
              note="The old ones no longer work. Save these now: they are shown only once."
            />
            <button
              type="button"
              onClick={back}
              data-testid="two-factor-codes-done"
              className={BTN_SECONDARY}
            >
              I have saved them
            </button>
          </div>
        ) : view.kind === 'confirming' ? (
          <form onSubmit={(event) => confirm(event, view.change)} className="space-y-2">
            {!hasPassword && (
              <p ref={focusOnArrival} tabIndex={-1} className="text-[12.5px] text-ink-700 outline-none">
                Turn the authenticator app off? Sign-in will no longer ask for it.
              </p>
            )}
            <div className="flex flex-wrap items-end gap-2">
              {hasPassword && (
                <div className="min-w-0 flex-1 basis-56">
                  <PasswordField
                    label={CHANGE[view.change].asks}
                    testId="two-factor-password-input"
                    name="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                    autoFocus
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={pending || (hasPassword && password.length === 0)}
                aria-busy={pending}
                data-testid="two-factor-confirm"
                className={
                  view.change === 'turn-off' ? `${DANGER} h-10 border border-declined/30` : BTN_PRIMARY
                }
              >
                {pending && <Spinner />}
                {pending ? CHANGE[view.change].busy : CHANGE[view.change].button}
              </button>
              <button
                type="button"
                onClick={back}
                disabled={pending}
                data-testid="two-factor-cancel"
                className={`${BTN_QUIET} h-10`}
              >
                {view.change === 'turn-off' ? 'Keep it on' : 'Cancel'}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {on ? (
                <>
                  <button
                    ref={firstAction}
                    type="button"
                    onClick={() => ask('new-codes')}
                    disabled={pending}
                    aria-busy={pending}
                    data-testid="two-factor-new-codes"
                    className={BTN_SECONDARY}
                  >
                    {pending && <Spinner />}
                    {pending ? CHANGE['new-codes'].busy : 'New recovery codes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => ask('turn-off')}
                    disabled={pending}
                    data-testid="two-factor-turn-off"
                    className={DANGER}
                  >
                    Turn off
                  </button>
                </>
              ) : (
                <button
                  ref={firstAction}
                  type="button"
                  onClick={() => ask('set-up')}
                  disabled={pending}
                  aria-busy={pending}
                  data-testid="two-factor-set-up"
                  className={BTN_PRIMARY}
                >
                  {pending && <Spinner />}
                  {pending ? CHANGE['set-up'].busy : 'Set up'}
                </button>
              )}
            </div>
            {!hasPassword && !stepUpOk && !error && (
              <p
                className="flex items-center gap-1.5 text-[12px] text-ink-500"
                data-testid="two-factor-confirm-first"
              >
                <Lock size={12} className="shrink-0" aria-hidden /> Changes here need you to confirm it is you
                first.
              </p>
            )}
          </>
        )}

        {error && <InlineError testId="two-factor-error">{error}</InlineError>}
      </div>
    </SettingsCard>
  );
}
