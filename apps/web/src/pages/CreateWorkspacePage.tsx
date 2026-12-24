import { ArrowLeft, Building2, Loader2, RotateCw, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { FormNotice, SubmitButton, TextField } from '../components/auth/fields.tsx';
import { ApiError, apiFetch, signOut } from '../lib/api.ts';
import { UNREACHABLE } from '../lib/auth-errors.ts';

const NewWorkspaceContextSchema = z.object({
  email: z.string(),
  needsName: z.boolean(),
  owned: z.number().int(),
  limit: z.number().int(),
  termsUrl: z.string().nullable(),
  privacyUrl: z.string().nullable(),
});
type NewWorkspaceContext = z.infer<typeof NewWorkspaceContextSchema>;

type View =
  | { kind: 'loading' }
  /** The server did not answer, or faulted: not a refusal, so the page offers to try again. */
  | { kind: 'unreachable' }
  | { kind: 'closed'; message: string }
  | { kind: 'unverified'; message: string }
  | { kind: 'ready'; context: NewWorkspaceContext };

const SIGN_UP = `/login?new=1&next=${encodeURIComponent('/new-workspace')}`;

/**
 * Where a new account names its first workspace, and an owner starts another. Someone signed out
 * is sent to sign up first; the server decides whether sign-up is open at all.
 */
export function CreateWorkspacePage() {
  const navigate = useNavigate();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // One per form: a retry after a lost answer returns the workspace the first try created.
  const [requestKey] = useState(() => crypto.randomUUID());

  const load = useCallback(
    (isActive: () => boolean = () => true) =>
      apiFetch<unknown>('/api/workspaces/new')
        .then((body) => NewWorkspaceContextSchema.parse(body))
        .then(
          (context) => {
            if (isActive()) setView({ kind: 'ready', context });
          },
          (e: unknown) => {
            if (!isActive()) return;
            if (e instanceof ApiError && e.code === 'unauthorized') {
              navigate(SIGN_UP, { replace: true });
            } else if (e instanceof ApiError && e.code === 'email_unverified') {
              setView({ kind: 'unverified', message: e.message });
            } else if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) {
              setView({ kind: 'closed', message: e.message });
            } else {
              setView({ kind: 'unreachable' });
            }
          },
        ),
    [navigate],
  );

  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => {
      active = false;
    };
  }, [load]);

  const submit = async (e: FormEvent, context: NewWorkspaceContext) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          workspaceName: workspaceName.trim(),
          ...(context.needsName ? { name: name.trim() } : {}),
          // What the page showed, so a change since it opened is caught rather than recorded.
          acceptedTerms: context.termsUrl === null ? null : agreed ? context.termsUrl : undefined,
          privacyNotice: context.privacyUrl,
          accountEmail: context.email,
          requestKey,
        }),
      });
      // A full load, so the console starts in the new workspace.
      window.location.assign('/cases');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : UNREACHABLE);
      setBusy(false);
      // The page showed an account or terms that are no longer current: show the current ones.
      if (err instanceof ApiError && (err.code === 'account_changed' || err.code === 'terms_changed')) {
        setAgreed(false);
        void load();
      }
    }
  };

  if (view.kind === 'loading') {
    return (
      <AuthFrame testId="new-workspace-loading" title="New workspace">
        <div role="status" className="mt-8 flex items-center justify-center gap-2 text-[13px] text-ink-500">
          <Loader2 className="animate-spin" size={16} aria-hidden /> One moment…
        </div>
      </AuthFrame>
    );
  }

  if (view.kind === 'unreachable') {
    return (
      <AuthFrame testId="new-workspace-unreachable" title="New workspace">
        <WifiOff className="mt-6 text-ink-500" size={26} aria-hidden />
        <h1 className="mt-3 text-[20px] font-semibold tracking-tight text-ink-950">
          We could not reach the server
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
          Nothing was created. Check your connection, then try again.
        </p>
        <button
          type="button"
          onClick={() => {
            setView({ kind: 'loading' });
            void load();
          }}
          data-testid="new-workspace-retry"
          className="btn-press mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
        >
          <RotateCw size={15} aria-hidden /> Try again
        </button>
      </AuthFrame>
    );
  }

  if (view.kind === 'closed') {
    return (
      <AuthFrame testId="new-workspace-closed" title="New workspace">
        <h1 className="mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
          Sign-up is not open here
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">{view.message}</p>
        <Link
          to="/login"
          data-testid="new-workspace-sign-in"
          className="btn-press mt-6 block w-full rounded-xl border border-border py-2.5 text-center text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Go to sign in
        </Link>
      </AuthFrame>
    );
  }

  if (view.kind === 'unverified') {
    return (
      <AuthFrame testId="new-workspace-unverified" title="New workspace">
        <h1 className="mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
          Confirm your email first
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">{view.message}</p>
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          onClick={() => {
            setBusy(true);
            setError('');
            void signOut().then((left) => {
              if (left) return void navigate(SIGN_UP);
              setError('You are still signed in: the server did not answer. Try again.');
              setBusy(false);
            });
          }}
          data-testid="new-workspace-confirm-email"
          className="btn-press mt-6 w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white enabled:hover:bg-ink-800 disabled:opacity-60"
        >
          {busy ? 'One moment…' : 'Sign in with an emailed code'}
        </button>
        {error && (
          <FormNotice kind="error" testId="new-workspace-confirm-email-error">
            {error}
          </FormNotice>
        )}
      </AuthFrame>
    );
  }

  const { context } = view;
  const another = context.owned > 0;

  if (context.owned >= context.limit) {
    return (
      <AuthFrame testId="new-workspace-limit" title="New workspace">
        <h1 className="mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
          You have all your workspaces
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
          You own {context.owned}, the most one person can have on this server. Invite colleagues into one of
          them instead: each person can then belong to many.
        </p>
        <Link
          to="/cases"
          data-testid="new-workspace-back"
          className="btn-press mt-6 block w-full rounded-xl border border-border py-2.5 text-center text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Back to your workspace
        </Link>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame testId="new-workspace" title="New workspace">
      <div className="mt-6 flex size-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
        <Building2 size={20} strokeWidth={1.75} aria-hidden />
      </div>
      <h1 className="heading-balance mt-4 text-[22px] font-semibold tracking-tight text-ink-950">
        {another ? 'Create another workspace' : 'Name your workspace'}
      </h1>
      <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
        Signed in as <span className="font-medium text-ink-800">{context.email}</span>. You will own it, and
        can invite your team once it is ready.
      </p>

      {error && (
        <FormNotice kind="error" testId="new-workspace-error">
          {error}
        </FormNotice>
      )}

      <form onSubmit={(e) => void submit(e, context)} className="mt-6 space-y-4">
        {context.needsName && (
          <TextField
            label="Your name"
            testId="new-workspace-your-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            autoFocus
            required
            maxLength={80}
            placeholder="Maya Okafor"
            hint="As teammates will see it."
          />
        )}
        <TextField
          label="Workspace name"
          testId="new-workspace-name"
          name="organization"
          value={workspaceName}
          onChange={(e) => setWorkspaceName(e.target.value)}
          autoComplete="organization"
          autoFocus={!context.needsName}
          required
          maxLength={120}
          placeholder="Acme Pay"
          hint="Usually your company. Applicants see it on their verification page; you can change it later."
        />

        {context.termsUrl && (
          <label className="flex items-start gap-2.5 text-[13px] leading-snug text-ink-700">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              required
              data-testid="new-workspace-terms"
              className="mt-0.5 size-4 shrink-0 rounded border-border accent-brand"
            />
            <span>
              I agree to the{' '}
              <a
                href={context.termsUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-brand underline-offset-2 hover:underline"
              >
                terms of service
              </a>
              {context.privacyUrl && (
                <>
                  {' '}
                  and have read the{' '}
                  <a
                    href={context.privacyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium text-brand underline-offset-2 hover:underline"
                  >
                    privacy notice
                  </a>
                </>
              )}
              .
            </span>
          </label>
        )}
        {!context.termsUrl && context.privacyUrl && (
          <p className="text-[12px] text-ink-500">
            How your data is handled:{' '}
            <a
              href={context.privacyUrl}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-brand underline-offset-2 hover:underline"
            >
              privacy notice
            </a>
            .
          </p>
        )}

        <SubmitButton busy={busy} busyLabel="Setting up your workspace…" testId="new-workspace-submit">
          Create workspace
        </SubmitButton>
      </form>

      {another && (
        <Link
          to="/cases"
          data-testid="new-workspace-cancel"
          className="mt-4 flex items-center justify-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-800"
        >
          <ArrowLeft size={14} aria-hidden /> Back to your workspace
        </Link>
      )}
    </AuthFrame>
  );
}
