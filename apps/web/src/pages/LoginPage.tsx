import { ArrowLeft, Fingerprint, KeyRound, Loader2, Mail } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { FormNotice, PasswordField, SubmitButton, TextField } from '../components/auth/fields.tsx';
import { GoogleMark } from '../components/auth/GoogleMark.tsx';
import { TwoFactorStep } from '../components/login/TwoFactorStep.tsx';
import { Tabs } from '../components/Tabs.tsx';
import { apiFetch, authClient } from '../lib/api.ts';
import { authProblem, oauthProblem, UNREACHABLE, type AuthProblem } from '../lib/auth-errors.ts';
import { safeNextPath } from '../lib/next-path.ts';
import type { SetupStatus } from './AuthPages.tsx';

type Mode = 'otp' | 'password' | '2fa';
type Busy = 'code' | 'verify' | 'password' | 'passkey' | 'google' | null;

const ALT_BUTTON =
  'btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-2.5 text-[13.5px] font-medium text-ink-900 transition-colors enabled:hover:border-border-strong enabled:hover:bg-ink-50 disabled:opacity-60';

/** The address a page that sent the person here already knows, such as an invitation's. */
function emailFrom(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('email' in state)) return '';
  return typeof state.email === 'string' ? state.email : '';
}

export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const [status, setStatus] = useState<SetupStatus | null>(null);
  // Signing up is signing in by emailed code for the first time: the code proves the address.
  const creating = params.get('new') === '1' && status?.signUpOpen === true;
  const [mode, setMode] = useState<Mode>('otp');
  const [email, setEmail] = useState(() => emailFrom(location.state));
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  // A sign-in Google sent back says why in the address.
  const [error, setError] = useState(() => {
    const code = params.get('error');
    return code ? oauthProblem(code) : '';
  });
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);

  // A production server with no mail server cannot deliver a code, and its log never shows one.
  const noCodes = status?.codeDelivery === 'none';

  useEffect(() => {
    apiFetch<SetupStatus>('/api/setup/status')
      .then((s) => {
        setStatus(s);
        // Only from the starting tab: a choice made, or a two-factor step reached, meanwhile stays.
        if (s.codeDelivery === 'none' && s.passwordLoginEnabled) {
          setMode((current) => (current === 'otp' ? 'password' : current));
        }
        // The operator claims a cloud server from the setup link; visitors sign up meanwhile.
        if (!s.claimed && !s.signUpOpen) void navigate('/setup');
      })
      .catch(() => {});
  }, [navigate]);

  // The code field takes the keyboard as it appears, so the next thing typed is the code.
  useEffect(() => {
    if (otpSent) codeInput.current?.focus();
  }, [otpSent]);

  /** Runs one sign-in step: one at a time, and a request that never arrives is said, not swallowed. */
  const step = async (kind: Exclude<Busy, null>, run: () => Promise<void>) => {
    if (busy) return;
    setError('');
    setBusy(kind);
    try {
      await run();
    } catch {
      setError(UNREACHABLE);
    } finally {
      setBusy(null);
    }
  };
  const refused = (problem: AuthProblem, fallback: string) => setError(authProblem(problem, fallback) ?? '');
  const address = () => email.trim().toLowerCase();

  // The answer is the same whether or not the address can sign in, so it confirms the request,
  // not that a code was sent.
  const requestCode = () =>
    step('code', async () => {
      setInfo('');
      const { error: otpErr } = await authClient.emailOtp.sendVerificationOtp({
        email: address(),
        type: 'sign-in',
      });
      if (otpErr) {
        refused(otpErr, 'The code could not be sent. Try again.');
        // Told to wait, the person may still hold a code sent earlier, so the code field opens.
        if (otpErr.status === 429) setOtpSent(true);
        return;
      }
      setInfo(
        status?.codeDelivery === 'log'
          ? 'A 6-digit code was made. No mail server is set up, so it is in the server log.'
          : otpSent
            ? 'Asked again. If this address can sign in here, its code is on the way.'
            : 'If this address can sign in here, a 6-digit code is on its way. It can take a minute, so check spam too.',
      );
      setOtpSent(true);
    });

  // A first factor, a code or a password, signs in, or asks for the authenticator app when it is on.
  const signedIn = (data: unknown) => {
    if (typeof data === 'object' && data !== null && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
      // The note about where the emailed code went belongs to the step just finished.
      setInfo('');
      setMode('2fa');
      return;
    }
    onAuthenticated();
    void navigate(next);
  };

  const handleOtp = (e: FormEvent) => {
    e.preventDefault();
    if (!otpSent) return void requestCode();
    void step('verify', async () => {
      const { data, error: verErr } = await authClient.signIn.emailOtp({ email: address(), otp: otpCode });
      if (verErr) {
        refused(verErr, 'That code is not right, or has run out.');
        codeInput.current?.select();
      } else signedIn(data);
    });
  };

  const handlePasswordSignIn = (e: FormEvent) => {
    e.preventDefault();
    void step('password', async () => {
      const { data, error: signErr } = await authClient.signIn.email({ email: address(), password });
      if (signErr) refused(signErr, 'The email or password is not right.');
      else signedIn(data);
    });
  };

  const handlePasskeySignIn = () =>
    step('passkey', async () => {
      const { error: pkErr } = await authClient.signIn.passkey();
      if (pkErr) return refused(pkErr, 'No passkey on this device matched.');
      onAuthenticated();
      void navigate(next);
    });

  const handleGoogleSignIn = () =>
    step('google', async () => {
      const back = `/login?next=${encodeURIComponent(next)}`;
      const { error: googleErr } = await authClient.signIn.social({
        provider: 'google',
        callbackURL: next,
        errorCallbackURL: back,
      });
      if (googleErr) refused(googleErr, 'Google sign-in did not start. Try again.');
    });

  const useAnotherAddress = () => {
    setOtpSent(false);
    setOtpCode('');
    setError('');
    setInfo('');
    emailInput.current?.focus();
  };

  const startOver = () => {
    setMode(noCodes ? 'password' : 'otp');
    setOtpSent(false);
    setOtpCode('');
    setPassword('');
    setError('');
    setInfo('');
  };

  const heading =
    mode === '2fa'
      ? 'Two-factor verification'
      : creating
        ? 'Create your OpenKYC account'
        : next.startsWith('/invite/')
          ? 'Sign in to accept your invitation'
          : 'Sign in to OpenKYC';

  const emailField = (readOnly: boolean) => (
    <TextField
      label="Work email"
      testId="login-email-input"
      inputRef={emailInput}
      type="email"
      name="email"
      autoComplete="username"
      autoCapitalize="none"
      spellCheck={false}
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      placeholder="maya@example.com"
      required
      readOnly={readOnly}
      trailing={
        readOnly && (
          <button
            type="button"
            onClick={useAnotherAddress}
            data-testid="login-change-email"
            className="rounded-md px-2 py-1 text-[12px] font-medium text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-950"
          >
            Change
          </button>
        )
      }
    />
  );

  return (
    <AuthFrame testId="login-page" title={mode === '2fa' ? 'Two-factor verification' : 'Sign in'}>
      <h1 className="heading-balance mt-6 text-[22px] font-semibold tracking-tight text-ink-950">
        {heading}
      </h1>
      <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
        {mode === '2fa'
          ? 'One more step: a code from your authenticator app, or one of your recovery codes.'
          : creating
            ? 'Enter your work email and we will send a 6-digit code. There is no password to set up.'
            : 'Use a code we email you, your password or a passkey.'}
      </p>

      {error && (
        <FormNotice kind="error" testId="login-error">
          {error}
        </FormNotice>
      )}
      {info && (
        <FormNotice kind="info" testId="login-info">
          {info}
        </FormNotice>
      )}

      {mode === '2fa' ? (
        <>
          <TwoFactorStep
            onError={setError}
            onSignedIn={() => {
              onAuthenticated();
              void navigate(next);
            }}
          />
          <button
            type="button"
            onClick={startOver}
            data-testid="two-factor-back"
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12.5px] font-medium text-ink-600 transition-colors hover:text-ink-950"
          >
            <ArrowLeft size={13} aria-hidden /> Back to sign-in
          </button>
        </>
      ) : (
        <>
          {!creating && (
            <Tabs
              label="How to sign in"
              panelId="login-panel"
              tone="soft"
              stretch
              className="mt-6"
              selected={mode}
              onSelect={(id) => {
                setMode(id);
                setError('');
              }}
              tabs={[
                {
                  id: 'otp',
                  testId: 'tab-email-code',
                  label: (
                    <>
                      <Mail size={14} strokeWidth={1.75} aria-hidden /> Email code
                    </>
                  ),
                },
                {
                  id: 'password',
                  testId: 'tab-password',
                  label: (
                    <>
                      <KeyRound size={14} strokeWidth={1.75} aria-hidden /> Password
                    </>
                  ),
                },
              ]}
            />
          )}

          <div id="login-panel" role={creating ? undefined : 'tabpanel'} aria-label={heading}>
            {(mode === 'otp' || creating) && noCodes ? (
              <p
                data-testid="login-no-codes"
                className="mt-5 rounded-lg bg-ink-50 px-3 py-2.5 text-[13px] leading-relaxed text-ink-600"
              >
                This server cannot send sign-in codes, because no mail server is set up.{' '}
                {status?.passwordLoginEnabled && !creating ? 'Sign in with your password, or ask' : 'Ask'}{' '}
                whoever runs it to set up email.
              </p>
            ) : mode === 'otp' || creating ? (
              <form onSubmit={handleOtp} className="mt-5 space-y-4" data-testid="login-otp-form">
                {emailField(otpSent)}
                {otpSent && (
                  <div className="fade-in">
                    <TextField
                      label="6-digit sign-in code"
                      testId="login-otp-input"
                      inputRef={codeInput}
                      name="code"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      value={otpCode}
                      // A pasted code may carry spaces or a dash; only its digits count.
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      required
                      inputClassName="text-center font-mono !text-[18px] tracking-[0.25em]"
                    />
                  </div>
                )}
                <SubmitButton
                  busy={busy === 'code' || busy === 'verify'}
                  busyLabel={busy === 'verify' ? 'Checking the code…' : 'Sending…'}
                  disabled={busy !== null}
                  testId="login-otp-submit"
                >
                  {otpSent
                    ? creating
                      ? 'Verify & continue'
                      : 'Verify & sign in'
                    : 'Email me a 6-digit code'}
                </SubmitButton>
                {otpSent && (
                  <button
                    type="button"
                    onClick={() => void requestCode()}
                    disabled={busy !== null}
                    data-testid="login-otp-resend"
                    className="w-full rounded-lg py-1.5 text-[13px] font-medium text-ink-600 transition-colors hover:text-ink-950 disabled:opacity-50"
                  >
                    No code? Send it again
                  </button>
                )}
              </form>
            ) : (
              <form
                onSubmit={handlePasswordSignIn}
                className="mt-5 space-y-4"
                data-testid="login-password-form"
              >
                {emailField(false)}
                <PasswordField
                  label="Password"
                  testId="login-password-input"
                  name="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <SubmitButton
                  busy={busy === 'password'}
                  busyLabel="Signing in…"
                  disabled={busy !== null}
                  testId="login-password-submit"
                >
                  Sign in
                </SubmitButton>
              </form>
            )}
          </div>

          {(!creating || status?.googleEnabled) && (
            <div className="my-5 flex items-center gap-3 text-[11.5px] text-ink-500">
              <span className="h-px flex-1 bg-border" />
              <span>or continue with</span>
              <span className="h-px flex-1 bg-border" />
            </div>
          )}

          <div className="space-y-2.5">
            {!creating && (
              <button
                type="button"
                onClick={() => void handlePasskeySignIn()}
                disabled={busy !== null}
                aria-busy={busy === 'passkey'}
                data-testid="passkey-signin-button"
                className={ALT_BUTTON}
              >
                {busy === 'passkey' ? (
                  <Loader2 size={16} className="animate-spin text-brand" aria-hidden />
                ) : (
                  <Fingerprint size={16} strokeWidth={1.75} className="text-brand" aria-hidden />
                )}
                {busy === 'passkey' ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
              </button>
            )}

            {status?.googleEnabled && (
              <button
                type="button"
                onClick={() => void handleGoogleSignIn()}
                disabled={busy !== null}
                aria-busy={busy === 'google'}
                data-testid="google-signin-button"
                className={ALT_BUTTON}
              >
                {busy === 'google' ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <GoogleMark className="size-[15px]" />
                )}
                {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
              </button>
            )}
          </div>

          {status?.signUpOpen && (
            <p className="mt-6 text-center text-[13px] text-ink-500">
              {creating ? 'Already have an account? ' : 'New to OpenKYC? '}
              <Link
                to={creating ? '/login' : `/login?new=1&next=${encodeURIComponent('/new-workspace')}`}
                onClick={() => {
                  setOtpSent(false);
                  setOtpCode('');
                  setError('');
                  setInfo('');
                }}
                data-testid={creating ? 'login-instead-link' : 'sign-up-link'}
                className="rounded font-medium text-brand underline-offset-2 hover:underline"
              >
                {creating ? 'Sign in' : 'Create a workspace'}
              </Link>
            </p>
          )}
        </>
      )}
    </AuthFrame>
  );
}
