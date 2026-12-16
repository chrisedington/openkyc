import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Logo } from '../components/Logo.tsx';
import { apiFetch, ApiError } from '../lib/api.ts';

export interface SetupStatus {
  claimed: boolean;
  deploymentMode: 'self_hosted' | 'cloud';
  registrationMode: string;
  passwordLoginEnabled: boolean;
  googleEnabled: boolean;
  /** How a sign-in code reaches the person: by email, in the server log (development), or not at all. */
  codeDelivery: 'email' | 'log' | 'none';
  /** Cloud mode with registration open: anyone may create an account and a workspace. */
  signUpOpen?: boolean;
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
            <p className="mt-1 text-[11.5px] text-ink-500">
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
