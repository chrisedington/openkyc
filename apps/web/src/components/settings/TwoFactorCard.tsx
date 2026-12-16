import { Lock, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { authClient } from '../../lib/api.ts';
import { StatusChip } from '../StatusChip.tsx';
import { RecoveryCodes } from './RecoveryCodes.tsx';

const FIELD = 'min-w-0 flex-1 rounded-lg border border-border px-3 py-1.5 text-[13px]';
const PRIMARY =
  'btn-press shrink-0 rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-ink-800 disabled:opacity-50';
const SECONDARY =
  'btn-press shrink-0 rounded-lg border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50 disabled:opacity-50';
const QUIET =
  'btn-press shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-ink-600 hover:bg-ink-50 disabled:opacity-50';
const DANGER =
  'btn-press shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-declined hover:bg-declined-soft disabled:opacity-50';

/** What the server answers a change to the second factor until the person confirms it is them. */
const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

type Change = 'set-up' | 'new-codes' | 'turn-off';

const CHANGE: Record<Change, { asks: string; button: string; busy: string }> = {
  'set-up': { asks: 'set up an authenticator app', button: 'Set up', busy: 'Setting up…' },
  'new-codes': { asks: 'make new recovery codes', button: 'Make new codes', busy: 'Making codes…' },
  'turn-off': { asks: 'turn the authenticator app off', button: 'Turn off', busy: 'Turning off…' },
};

type View =
  | { kind: 'idle' }
  | { kind: 'confirming'; change: Change }
  | { kind: 'scanning'; qr: string; secret: string; backupCodes: string[] }
  | { kind: 'new-codes'; backupCodes: string[] };

interface AuthError {
  code?: string | undefined;
  message?: string | undefined;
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
    setError(e.code === 'INVALID_PASSWORD' ? 'That password is not correct.' : (e.message ?? fallback));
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
      const { error: e } = await authClient.twoFactor.verifyTotp({ code: code.trim() });
      if (e?.status === 401 || e?.code === 'INVALID_CODE') {
        setError(
          'That code is not right. Enter the 6 digits the app shows now: they change every 30 seconds.',
        );
      } else if (e) {
        setError(e.message ?? 'The app could not be turned on. Try again.');
      } else {
        back();
        setChanged({ from: false, to: true });
        onChanged('The authenticator app is on. Sign-in asks for a code from it from now on.');
      }
    });
  };

  return (
    <div className="surface-card space-y-4 p-5" data-testid="two-factor-card">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 font-semibold text-ink-950">
          <ShieldCheck size={16} className="shrink-0 text-brand" /> Authenticator app
        </span>
        <StatusChip tone={on ? 'approved' : 'neutral'} size="xs" testId="two-factor-status">
          {on ? 'On' : 'Off'}
        </StatusChip>
      </div>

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
                  className="block rounded-lg bg-ink-50 px-2.5 py-1.5 font-mono text-[12px] tracking-wide break-words text-ink-900"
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
          <div className="space-y-2">
            <label htmlFor="two-factor-code" className="block text-[12.5px] font-medium text-ink-900">
              3. Enter the 6 digits the app shows.
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="two-factor-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                data-testid="two-factor-code-input"
                className={`${FIELD} font-mono`}
              />
              <button
                type="submit"
                disabled={pending || code.trim().length === 0}
                data-testid="two-factor-activate"
                className={PRIMARY}
              >
                {pending ? 'Checking…' : 'Turn on'}
              </button>
              <button
                type="button"
                onClick={back}
                disabled={pending}
                data-testid="two-factor-cancel"
                className={QUIET}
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
          <button type="button" onClick={back} data-testid="two-factor-codes-done" className={SECONDARY}>
            Done
          </button>
        </div>
      ) : view.kind === 'confirming' ? (
        <form onSubmit={(event) => confirm(event, view.change)} className="space-y-2">
          {hasPassword ? (
            <label htmlFor="two-factor-password" className="block text-[12.5px] text-ink-600">
              Enter your password to {CHANGE[view.change].asks}.
            </label>
          ) : (
            <p ref={focusOnArrival} tabIndex={-1} className="text-[12.5px] text-ink-600 outline-none">
              Turn the authenticator app off? Sign-in will no longer ask for it.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {hasPassword && (
              <input
                id="two-factor-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
                data-testid="two-factor-password-input"
                className={FIELD}
              />
            )}
            <button
              type="submit"
              disabled={pending || (hasPassword && password.length === 0)}
              data-testid="two-factor-confirm"
              className={view.change === 'turn-off' ? `${DANGER} border border-declined/30` : PRIMARY}
            >
              {pending ? CHANGE[view.change].busy : CHANGE[view.change].button}
            </button>
            <button
              type="button"
              onClick={back}
              disabled={pending}
              data-testid="two-factor-cancel"
              className={QUIET}
            >
              {view.change === 'turn-off' ? 'Keep it on' : 'Cancel'}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed text-ink-600">
            {on
              ? 'Sign-in asks for a code from your authenticator app after your password or emailed code. If you lose the app, a recovery code stands in for it, once each.'
              : 'After your password or emailed code, sign-in also asks for a 6-digit code from an app such as 1Password, Google Authenticator or Microsoft Authenticator.'}{' '}
            {usesGoogle
              ? 'Signing in with a passkey or with Google skips it: each checks it is you on its own.'
              : 'Signing in with a passkey skips it: a passkey is already a second factor.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {on ? (
              <>
                <button
                  ref={firstAction}
                  type="button"
                  onClick={() => ask('new-codes')}
                  disabled={pending}
                  data-testid="two-factor-new-codes"
                  className={SECONDARY}
                >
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
                data-testid="two-factor-set-up"
                className={PRIMARY}
              >
                {pending ? CHANGE['set-up'].busy : 'Set up'}
              </button>
            )}
          </div>
          {!hasPassword && !stepUpOk && !error && (
            <p
              className="flex items-center gap-1.5 text-[12px] text-ink-500"
              data-testid="two-factor-confirm-first"
            >
              <Lock size={12} className="shrink-0" /> Changes here need you to confirm it is you first.
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-[12.5px] text-declined" data-testid="two-factor-error">
          {error}
        </p>
      )}
    </div>
  );
}
