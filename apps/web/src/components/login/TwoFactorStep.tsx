import { useState, type FormEvent } from 'react';
import { authClient } from '../../lib/api.ts';

const NOT_CHECKED = 'The code could not be checked. Check your connection and try again.';
const ALREADY_SIGNED_IN =
  'Another tab signed this browser in meanwhile, so the code was not used. Sign out in that tab to finish here, or reload this page to use that sign-in.';

const FIELD =
  'mt-1 w-full rounded-lg border border-border px-3 py-2.5 text-center font-mono text-[18px] text-ink-950';

/**
 * The second step of a sign-in, by password or emailed code, for someone with an authenticator app:
 * a code from the app, or one of the recovery codes shown when they set it up, for when the app is
 * not at hand.
 */
export function TwoFactorStep({
  onSignedIn,
  onError,
}: {
  onSignedIn: () => void;
  onError: (message: string) => void;
}) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  // Off unless chosen: on a shared computer, a trusted browser skips this step for whoever is next.
  const [trustBrowser, setTrustBrowser] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    onError('');
    setBusy(true);
    try {
      // While the browser holds a session, Better Auth checks the code against that session, not
      // this sign-in, and would spend a recovery code on it. Another tab may have signed in since,
      // so nothing is sent until that tab's session is gone. The lookup only reads: a refresh would
      // write a session cookie, which could land over one another tab has just set.
      const { data: held, error: lookup } = await authClient.getSession({ query: { disableRefresh: true } });
      if (lookup || held?.session) {
        onError(lookup ? NOT_CHECKED : ALREADY_SIGNED_IN);
        return;
      }
      const { error } = useRecovery
        ? await authClient.twoFactor.verifyBackupCode({ code: code.trim(), trustDevice: trustBrowser })
        : await authClient.twoFactor.verifyTotp({ code: code.trim(), trustDevice: trustBrowser });
      if (error) {
        onError(
          error.message ??
            (useRecovery
              ? 'That recovery code is not correct, or was used already.'
              : 'Invalid authenticator code.'),
        );
      } else onSignedIn();
    } catch {
      onError(NOT_CHECKED);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-6 space-y-4" data-testid="two-factor-step">
      <div>
        <label className="block text-[12px] font-medium text-ink-700" htmlFor="totp-code">
          {useRecovery ? 'Recovery code' : 'Authenticator code'}
        </label>
        <input
          id="totp-code"
          data-testid="totp-code-input"
          inputMode={useRecovery ? 'text' : 'numeric'}
          autoComplete="one-time-code"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={useRecovery ? 32 : 6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder={useRecovery ? 'xxxxx-xxxxx' : '000000'}
          required
          className={`${FIELD} ${useRecovery ? 'tracking-[0.08em]' : 'tracking-[0.25em]'}`}
        />
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-ink-600">
        <input
          type="checkbox"
          data-testid="two-factor-trust-browser"
          checked={trustBrowser}
          onChange={(e) => setTrustBrowser(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-border accent-ink-950"
        />
        <span>Skip this step on this browser for 30 days. Leave it off on a shared computer.</span>
      </label>
      <button
        type="submit"
        disabled={busy}
        data-testid="totp-submit-button"
        className="btn-press w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-60"
      >
        {busy ? 'Checking…' : useRecovery ? 'Use recovery code' : 'Verify code'}
      </button>
      <button
        type="button"
        data-testid="two-factor-use-recovery"
        onClick={() => {
          setUseRecovery(!useRecovery);
          setCode('');
          onError('');
        }}
        className="w-full text-center text-[12.5px] font-medium text-ink-600 underline-offset-2 hover:text-ink-950 hover:underline"
      >
        {useRecovery ? 'Use a code from the app instead' : 'No access to the app? Use a recovery code'}
      </button>
    </form>
  );
}
