import { Fingerprint, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Logo } from '../components/Logo.tsx';
import { apiFetch, ApiError, authClient } from '../lib/api.ts';

interface SetupStatus {
  claimed: boolean;
  deploymentMode: 'self_hosted' | 'cloud';
  registrationMode: string;
  passwordLoginEnabled: boolean;
  googleEnabled: boolean;
  mailTransport: string;
}

export function SetupPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('Acme Pay');
  const [setupToken, setSetupToken] = useState(params.get('token') ?? '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiFetch('/api/setup/claim', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          workspaceName,
          setupToken: setupToken || undefined,
        }),
      });
      onAuthenticated();
      navigate('/cases');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to complete setup.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ink-50/60 px-4 py-10">
      <div className="surface-float w-full max-w-md p-8">
        <Logo className="h-7 w-auto" />
        <h1 className="heading-balance mt-6 text-[22px] font-semibold tracking-tight text-ink-950">
          Claim your OpenKYC instance
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
          Create the first workspace owner account. Once claimed, self-hosted instances switch to invite-only
          registration automatically.
        </p>

        {error && (
          <div
            data-testid="setup-error"
            className="mt-4 rounded-lg border border-declined/20 bg-declined-soft px-3.5 py-2.5 text-[13px] text-declined"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-[12px] font-medium text-ink-700" htmlFor="setup-ws">
              Workspace name
            </label>
            <input
              id="setup-ws"
              data-testid="setup-workspace-input"
              value={workspaceName}
              onChange={(e) => setWorkspaceName(e.target.value)}
              required
              className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950 focus:border-brand"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-700" htmlFor="setup-name">
              Your name
            </label>
            <input
              id="setup-name"
              data-testid="setup-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Maya Osei"
              required
              className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950 focus:border-brand"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-700" htmlFor="setup-email">
              Work email
            </label>
            <input
              id="setup-email"
              data-testid="setup-email-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="maya@example.com"
              required
              className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950 focus:border-brand"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-ink-700" htmlFor="setup-password">
              Passphrase (8–128 characters)
            </label>
            <input
              id="setup-password"
              data-testid="setup-password-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={8}
              required
              className="mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950 focus:border-brand"
            />
            <p className="mt-1 text-[11.5px] text-ink-400">
              Commonly breached passwords are refused. Add a passkey and TOTP 2FA after signing in.
            </p>
          </div>
          {params.get('token') && (
            <div>
              <label className="block text-[12px] font-medium text-ink-700" htmlFor="setup-token">
                Claim token
              </label>
              <input
                id="setup-token"
                data-testid="setup-token-input"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                className="mt-1 w-full rounded-lg border border-border bg-ink-50 px-3 py-2 font-mono text-[12px] text-ink-700"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            data-testid="setup-submit-button"
            className="btn-press w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-50"
          >
            {submitting ? 'Setting up workspace…' : 'Create owner account'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function LoginPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [mode, setMode] = useState<'otp' | 'password' | '2fa'>('otp');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<SetupStatus>('/api/setup/status')
      .then((s) => {
        setStatus(s);
        if (!s.claimed) navigate('/setup');
      })
      .catch(() => {});
  }, [navigate]);

  const handleSendOtp = async (e: FormEvent) => {
    e.preventDefault();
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
      } else {
        setOtpSent(true);
        setInfo(
          status?.mailTransport === 'log-mail'
            ? '6-digit code generated. Check your server console output (MAIL_TRANSPORT=log).'
            : 'We sent a 6-digit code to your email address.',
        );
      }
    } finally {
      setBusy(false);
    }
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
        navigate('/cases');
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
        navigate('/cases');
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
        navigate('/cases');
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
        navigate('/cases');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    await authClient.signIn.social({ provider: 'google', callbackURL: '/cases' });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ink-50/60 px-4 py-10">
      <div className="surface-float w-full max-w-md p-8">
        <Logo className="h-7 w-auto" />
        <h1 className="heading-balance mt-6 text-[22px] font-semibold tracking-tight text-ink-950">
          {mode === '2fa' ? 'Two-factor verification' : 'Sign in to OpenKYC'}
        </h1>
        <p className="mt-1 text-[13.5px] text-ink-500">
          {mode === '2fa'
            ? 'Enter the 6-digit code from your authenticator app.'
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
                  mode === 'password' ? 'bg-white text-ink-950 shadow-sm' : 'text-ink-500 hover:text-ink-800'
                }`}
              >
                <KeyRound size={14} strokeWidth={1.75} /> Password
              </button>
            </div>

            {mode === 'otp' ? (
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
                  {otpSent ? 'Verify & sign in' : 'Email me a 6-digit code'}
                </button>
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

            <div className="my-5 flex items-center gap-3 text-[11.5px] text-ink-400">
              <span className="h-px flex-1 bg-border" />
              <span>or continue with</span>
              <span className="h-px flex-1 bg-border" />
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handlePasskeySignIn}
                data-testid="passkey-signin-button"
                className="btn-press flex w-full items-center justify-center gap-2 rounded-xl border border-border bg-white py-2.5 text-[13.5px] font-medium text-ink-900 hover:bg-ink-50"
              >
                <Fingerprint size={16} strokeWidth={1.75} className="text-brand" />
                Sign in with a passkey
              </button>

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
          </>
        )}
      </div>
    </div>
  );
}
