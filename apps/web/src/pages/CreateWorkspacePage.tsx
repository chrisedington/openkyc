import { ArrowLeft, Building2, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { AuthFrame } from '../components/AuthFrame.tsx';
import { ApiError, apiFetch, authClient } from '../lib/api.ts';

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
  | { kind: 'closed'; message: string }
  | { kind: 'unverified'; message: string }
  | { kind: 'ready'; context: NewWorkspaceContext };

const SIGN_UP = `/login?new=1&next=${encodeURIComponent('/new-workspace')}`;

const field = 'mt-1 w-full rounded-lg border border-border bg-white px-3 py-2 text-[14px] text-ink-950';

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
            } else {
              setView({
                kind: 'closed',
                message:
                  e instanceof ApiError ? e.message : 'This page could not load. Try again in a moment.',
              });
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
      setError(err instanceof ApiError ? err.message : 'That did not go through. Try again.');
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
      <AuthFrame testId="new-workspace-loading">
        <div className="mt-8 flex justify-center text-ink-500">
          <Loader2 className="animate-spin" size={20} />
        </div>
      </AuthFrame>
    );
  }

  if (view.kind === 'closed') {
    return (
      <AuthFrame testId="new-workspace-closed">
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
      <AuthFrame testId="new-workspace-unverified">
        <h1 className="mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
          Confirm your email first
        </h1>
        <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">{view.message}</p>
        <button
          type="button"
          onClick={() => void authClient.signOut().then(() => navigate(SIGN_UP))}
          data-testid="new-workspace-confirm-email"
          className="btn-press mt-6 w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
        >
          Sign in with an emailed code
        </button>
      </AuthFrame>
    );
  }

  const { context } = view;
  const another = context.owned > 0;

  if (context.owned >= context.limit) {
    return (
      <AuthFrame testId="new-workspace-limit">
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
    <AuthFrame testId="new-workspace">
      <div className="mt-6 flex size-10 items-center justify-center rounded-xl bg-brand-soft text-brand">
        <Building2 size={20} strokeWidth={1.75} />
      </div>
      <h1 className="heading-balance mt-4 text-[22px] font-semibold tracking-tight text-ink-950">
        {another ? 'Create another workspace' : 'Name your workspace'}
      </h1>
      <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
        Signed in as <span className="font-medium text-ink-800">{context.email}</span>. You will own it, and
        can invite your team once it is ready.
      </p>

      {error && (
        <div
          role="alert"
          data-testid="new-workspace-error"
          className="mt-4 rounded-lg border border-declined/20 bg-declined-soft px-3.5 py-2.5 text-[13px] text-declined"
        >
          {error}
        </div>
      )}

      <form onSubmit={(e) => void submit(e, context)} className="mt-6 space-y-4">
        {context.needsName && (
          <div>
            <label className="block text-[12px] font-medium text-ink-700" htmlFor="ws-your-name">
              Your name
            </label>
            <input
              id="ws-your-name"
              data-testid="new-workspace-your-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              autoFocus
              required
              maxLength={80}
              placeholder="Maya Okafor"
              className={field}
            />
            <p className="mt-1 text-[11.5px] text-ink-500">As teammates will see it.</p>
          </div>
        )}
        <div>
          <label className="block text-[12px] font-medium text-ink-700" htmlFor="ws-name">
            Workspace name
          </label>
          <input
            id="ws-name"
            data-testid="new-workspace-name"
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
            autoComplete="organization"
            autoFocus={!context.needsName}
            required
            maxLength={120}
            placeholder="Acme Pay"
            className={field}
          />
          <p className="mt-1 text-[11.5px] text-ink-500">
            Usually your company. Applicants see it on their verification page; you can change it later.
          </p>
        </div>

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

        <button
          type="submit"
          disabled={busy}
          data-testid="new-workspace-submit"
          className="btn-press flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-60"
        >
          {busy && <Loader2 className="animate-spin" size={15} />}
          {busy ? 'Setting up your workspace…' : 'Create workspace'}
        </button>
      </form>

      {another && (
        <Link
          to="/cases"
          data-testid="new-workspace-cancel"
          className="mt-4 flex items-center justify-center gap-1.5 text-[13px] text-ink-500 hover:text-ink-800"
        >
          <ArrowLeft size={14} /> Back to your workspace
        </Link>
      )}
    </AuthFrame>
  );
}
