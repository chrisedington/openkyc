import { Fingerprint, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Logo } from '../components/Logo.tsx';
import { apiFetch, authClient } from '../lib/api.ts';
import { safeNextPath } from '../lib/next-path.ts';
import type { SetupStatus } from './AuthPages.tsx';

export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const [status, setStatus] = useState<SetupStatus | null>(null);
  // Signing up is signing in by emailed code for the first time: the code proves the address.
  const creating = params.get('new') === '1' && status?.signUpOpen === true;
  const [mode, setMode] = useState<'otp' | 'password' | '2fa'>('otp');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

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
        if (!s.claimed && !s.signUpOpen) navigate('/setup');
      })
      .catch(() => {});
  }, [navigate]);

  // The answer is the same whether or not the address can sign in, so it confirms the request,
  // not that a code was sent.
  const requestCode = async () => {
    setError('');
    setInfo('');
    setBusy(true);
    try {
      const { error: otpErr } = await authClient.emailOtp.sendVerificationOtp({
        email: email.trim().toLowerCase(),
        type: 'sign-in',
      });
      if (otpErr) {
        setError(otpErr.message ?? 'Could not send sign-in code.');
        // Told to wait, the person may still hold a code sent earlier, so the code field opens.
        if (otpErr.status === 429) setOtpSent(true);
      } else {
        setInfo(
          status?.codeDelivery === 'log'
            ? 'A 6-digit code was made. No mail server is set up, so it is in the server log.'
            : otpSent
              ? 'Asked again. If this address can sign in here, its code is on the way.'
              : 'If this address can sign in here, a 6-digit code is on its way. It can take a minute, so check spam too.',
        );
        setOtpSent(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
    await requestCode();
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { error: verErr } = await authClient.signIn.emailOtp({
        email: email.trim().toLowerCase(),
        otp: otpCode.trim(),
      });
      if (verErr) {
        setError(verErr.message ?? 'Invalid or expired code.');
      } else {
        onAuthenticated();
        navigate(next);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { data, error: signErr } = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });
      if (signErr) {
        setError(signErr.message ?? 'Invalid email or password.');
      } else if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
        setMode('2fa');
      } else {
        onAuthenticated();
        navigate(next);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyTotp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { error: tfErr } = await authClient.twoFactor.verifyTotp({
        code: totpCode.trim(),
        trustDevice: true,
      });
      if (tfErr) {
        setError(tfErr.message ?? 'Invalid authenticator code.');
      } else {
        onAuthenticated();
        navigate(next);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeySignIn = async () => {
    setError('');
    setBusy(true);
    try {
      const { error: pkErr } = await authClient.signIn.passkey();
      if (pkErr) {
        setError(pkErr.message ?? 'No passkey matched on this device.');
      } else {
        onAuthenticated();
        navigate(next);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    await authClient.signIn.social({ provider: 'google', callbackURL: next });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ink-50/60 px-4 py-10">
      <div className="surface-float w-full max-w-md p-8">
        <Logo className="h-7 w-auto" />
        <h1 className="heading-balance mt-6 text-[22px] font-semibold tracking-tight text-ink-950">
          {mode === '2fa'
            ? 'Two-factor verification'
            : creating
              ? 'Create your OpenKYC account'
              : next.startsWith('/invite/')
                ? 'Sign in to accept your invitation'
                : 'Sign in to OpenKYC'}
        </h1>
        <p className="mt-1 text-[13.5px] text-ink-500">
          {mode === '2fa'
            ? 'Enter the 6-digit code from your authenticator app.'
            : creating
              ? 'Enter your work email and we will send a 6-digit code. There is no password to set up.'
              : 'Phishing-resistant passkeys, emailed sign-in codes, or workspace credentials.'}
        </p>

        {error && (
          <div
            data-testid="login-error"
            className="mt-4 rounded-lg border border-declined/20 bg-declined-soft px-3.5 py-2.5 text-[13px] text-declined"
          >
            {error}
          </div>
        )}
        {info && (
          <div
            data-testid="login-info"
            className="mt-4 rounded-lg border border-brand/20 bg-brand-soft px-3.5 py-2.5 text-[13px] text-brand-strong"
          >
            {info}
          </div>
        )}

        {mode === '2fa' ? (
          <form onSubmit={handleVerifyTotp} className="mt-6 space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-ink-700" htmlFor="totp-code">
                Authenticator code
              </label>
              <input
                id="totp-code"
                data-testid="totp-code-input"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="000000"
                required
                className="mt-1 w-full rounded-lg border border-border px-3 py-2.5 text-center font-mono text-[18px] tracking-[0.25em] text-ink-950"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              data-testid="totp-submit-button"
              className="btn-press w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
            >
              Verify code
            </button>
          </form>
        ) : (
          <>
            {!creating && (
              <div className="mt-6 grid grid-cols-2 gap-1 rounded-xl bg-ink-100/80 p-1 text-[13px]">
                <button
                  type="button"
                  data-testid="tab-email-code"
                  onClick={() => setMode('otp')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
                    mode === 'otp' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                  }`}
                >
                  <Mail size={14} strokeWidth={1.75} /> Email code
                </button>
                <button
                  type="button"
                  data-testid="tab-password"
                  onClick={() => setMode('password')}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
                    mode === 'password'
                      ? 'bg-white text-ink-950 shadow-sm'
                      : 'text-ink-500 hover:text-ink-800'
                  }`}
                >
                  <KeyRound size={14} strokeWidth={1.75} /> Password
                </button>
              </div>
            )}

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
              <form onSubmit={otpSent ? handleVerifyOtp : handleSendOtp} className="mt-5 space-y-4">
                <div>
                  <label className="block text-[12px] font-medium text-ink-700" htmlFor="otp-email">
                    Work email
                  </label>
                  <input
                    id="otp-email"
                    data-testid="login-email-input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="maya@example.com"
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950"
                  />
                </div>
                {otpSent && (
                  <div>
                    <label className="block text-[12px] font-medium text-ink-700" htmlFor="otp-code">
                      6-digit sign-in code
                    </label>
                    <input
                      id="otp-code"
                      data-testid="login-otp-input"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="123456"
                      required
                      className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-center font-mono text-[18px] tracking-[0.25em] text-ink-950"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="login-otp-submit"
                  className="btn-press w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
                >
                  {otpSent
                    ? creating
                      ? 'Verify & continue'
                      : 'Verify & sign in'
                    : 'Email me a 6-digit code'}
                </button>
                {otpSent && (
                  <button
                    type="button"
                    onClick={() => void requestCode()}
                    disabled={busy}
                    data-testid="login-otp-resend"
                    className="w-full rounded-lg py-1.5 text-[13px] font-medium text-ink-600 transition-colors hover:text-ink-950 disabled:opacity-50"
                  >
                    No code? Send it again
                  </button>
                )}
              </form>
            ) : (
              <form onSubmit={handlePasswordSignIn} className="mt-5 space-y-4">
                <div>
                  <label className="block text-[12px] font-medium text-ink-700" htmlFor="pw-email">
                    Work email
                  </label>
                  <input
                    id="pw-email"
                    data-testid="login-email-input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="maya@example.com"
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-ink-700" htmlFor="pw-input">
                    Password
                  </label>
                  <input
                    id="pw-input"
                    data-testid="login-password-input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="login-password-submit"
                  className="btn-press w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
                >
                  {busy ? 'Signing in…' : 'Sign in'}
                </button>
              </form>
            )}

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
                  onClick={handlePasskeySignIn}
                  data-testid="passkey-signin-button"
                  className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-2.5 text-[13.5px] font-medium text-ink-900 hover:bg-ink-50"
                >
                  <Fingerprint size={16} strokeWidth={1.75} className="text-brand" />
                  Sign in with a passkey
                </button>
              )}

              {status?.googleEnabled && (
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  data-testid="google-signin-button"
                  className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-2.5 text-[13.5px] font-medium text-ink-900 hover:bg-ink-50"
                >
                  <ShieldCheck size={16} strokeWidth={1.75} />
                  Continue with Google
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
                  className="font-medium text-brand underline-offset-2 hover:underline"
                >
                  {creating ? 'Sign in' : 'Create a workspace'}
                </Link>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
