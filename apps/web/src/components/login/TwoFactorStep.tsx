import { useRef, useState, type FormEvent } from 'react';
import { authClient } from '../../lib/api.ts';
import { authProblem } from '../../lib/auth-errors.ts';
import { SubmitButton, TextField } from '../auth/fields.tsx';

const NOT_CHECKED = 'The code could not be checked. Check your connection and try again.';
const ALREADY_SIGNED_IN =
  'Another tab signed this browser in meanwhile, so the code was not used. Sign out in that tab to finish here, or reload this page to use that sign-in.';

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
  const field = useRef<HTMLInputElement>(null);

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
        : await authClient.twoFactor.verifyTotp({ code, trustDevice: trustBrowser });
      if (error) {
        onError(
          authProblem(
            error,
            useRecovery
              ? 'That recovery code is not correct, or was used already.'
              : 'That code is not right. Check the app and try again.',
          ) ?? '',
        );
        // A wrong code is typed again, so the field is ready for it.
        field.current?.select();
      } else onSignedIn();
    } catch {
      onError(NOT_CHECKED);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-6 space-y-4" data-testid="two-factor-step">
      <TextField
        // A new field for the other kind of code, so it takes focus and its own keyboard.
        key={useRecovery ? 'recovery' : 'app'}
        label={useRecovery ? 'Recovery code' : '6-digit code from your authenticator app'}
        testId="totp-code-input"
        inputRef={field}
        name="code"
        inputMode={useRecovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        pattern={useRecovery ? undefined : '[0-9]{6}'}
        maxLength={useRecovery ? 32 : undefined}
        value={code}
        // An app's code pasted as "123 456" keeps only its digits; a recovery code is left as typed.
        onChange={(e) =>
          setCode(useRecovery ? e.target.value : e.target.value.replace(/\D/g, '').slice(0, 6))
        }
        placeholder={useRecovery ? 'xxxxx-xxxxx' : '123456'}
        required
        hint={
          useRecovery ? 'One of the codes you saved when you set the app up. Each works once.' : undefined
        }
        inputClassName={`text-center font-mono !text-[18px] ${
          useRecovery ? 'tracking-[0.08em]' : 'tracking-[0.25em]'
        }`}
      />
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
      <SubmitButton busy={busy} busyLabel="Checking…" testId="totp-submit-button">
        {useRecovery ? 'Use recovery code' : 'Verify code'}
      </SubmitButton>
      <button
        type="button"
        data-testid="two-factor-use-recovery"
        onClick={() => {
          setUseRecovery(!useRecovery);
          setCode('');
          onError('');
        }}
        className="w-full rounded-lg py-1.5 text-center text-[12.5px] font-medium text-ink-600 underline-offset-2 transition-colors hover:text-ink-950 hover:underline"
      >
        {useRecovery ? 'Use a code from the app instead' : 'No access to the app? Use a recovery code'}
      </button>
    </form>
  );
}
