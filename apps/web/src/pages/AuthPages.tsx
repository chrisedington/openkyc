import { Terminal } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { FormNotice, PasswordField, SubmitButton, TextField } from '../components/auth/fields.tsx';
import { apiFetch, ApiError } from '../lib/api.ts';
import { UNREACHABLE } from '../lib/auth-errors.ts';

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

/**
 * Where the person who runs a new server makes its first workspace and owner. The link that opens
 * it, with its single-use token, is printed in the server log: reading the log is the proof.
 */
export function SetupPage({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') ?? '';
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [claimed, setClaimed] = useState(false);

  // A server someone has claimed already has nothing to set up: its people sign in.
  useEffect(() => {
    let active = true;
    apiFetch<SetupStatus>('/api/setup/status').then(
      (status) => {
        if (active) setClaimed(status.claimed);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiFetch('/api/setup/claim', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          workspaceName: workspaceName.trim(),
          setupToken: token,
        }),
      });
      onAuthenticated();
      void navigate('/cases');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : UNREACHABLE);
      setSubmitting(false);
    }
  };

  if (claimed) {
    return (
      <AuthFrame testId="setup-claimed" title="Set up">
        <h1 className="heading-balance mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
          This server is already set up
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
          Someone has created its first workspace. Sign in, or ask an admin of your workspace for an
          invitation.
        </p>
        <Link
          to="/login"
          data-testid="setup-go-sign-in"
          className="btn-press mt-6 block w-full rounded-xl bg-ink-950 py-2.5 text-center text-[14px] font-medium text-white hover:bg-ink-800"
        >
          Go to sign in
        </Link>
      </AuthFrame>
    );
  }

  if (!token) {
    return (
      <AuthFrame testId="setup-needs-link" title="Set up">
        <span className="mt-6 flex size-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
          <Terminal size={19} strokeWidth={1.75} aria-hidden />
        </span>
        <h1 className="heading-balance mt-4 text-[20px] font-semibold tracking-tight text-ink-950">
          Open the setup link from the server log
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
          This server has no workspace yet. When it starts, it prints a one-time setup link in its log. Only
          someone who can read the log can create the first owner account, so the link is the way in.
        </p>
        <ol className="mt-4 space-y-2 text-[13px] leading-relaxed text-ink-700">
          <li className="flex gap-2.5">
            <span className="tabular mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-700">
              1
            </span>
            <span>
              Look in the server log for a line that ends in{' '}
              <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[12px] text-ink-800">
                /setup?token=…
              </code>
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="tabular mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-700">
              2
            </span>
            <span>Open that link in this browser. It works once, for 24 hours.</span>
          </li>
          <li className="flex gap-2.5">
            <span className="tabular mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-ink-100 text-[11px] font-semibold text-ink-700">
              3
            </span>
            <span>Link used up or expired? Restart the server and it prints a new one.</span>
          </li>
        </ol>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame testId="setup-page" title="Set up">
      <h1 className="heading-balance mt-6 text-[22px] font-semibold tracking-tight text-ink-950">
        Set up this OpenKYC server
      </h1>
      <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
        Name the first workspace and create its owner account. After this, people join by invitation.
      </p>

      {error && (
        <FormNotice kind="error" testId="setup-error">
          {error}
        </FormNotice>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
        <TextField
          label="Workspace name"
          testId="setup-workspace-input"
          name="organization"
          autoComplete="organization"
          autoFocus
          value={workspaceName}
          onChange={(e) => setWorkspaceName(e.target.value)}
          placeholder="Acme Pay"
          maxLength={120}
          required
          hint="Usually your company. Applicants see it on their verification page; you can change it later."
        />
        <TextField
          label="Your name"
          testId="setup-name-input"
          name="name"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Maya Osei"
          maxLength={80}
          required
        />
        <TextField
          label="Work email"
          testId="setup-email-input"
          type="email"
          name="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="maya@example.com"
          required
        />
        <PasswordField
          label="Password"
          testId="setup-password-input"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          maxLength={128}
          required
          hint="8 to 128 characters. Passwords found in known breaches are refused. You can add a passkey and an authenticator app once you are in."
        />
        <SubmitButton busy={submitting} busyLabel="Setting up…" testId="setup-submit-button">
          Create workspace and owner account
        </SubmitButton>
      </form>
    </AuthFrame>
  );
}
