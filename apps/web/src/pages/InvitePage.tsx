import { ROLE_COPY, type InvitationState, type TenantRole } from '@openkyc/core/browser';
import { ArrowRight, Clock, Loader2, MailX, RotateCw, UserPlus, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AuthFrame as Frame } from '../components/AuthFrame.tsx';
import { FormNotice, TextField } from '../components/auth/fields.tsx';
import { ApiError, apiFetch, signOut } from '../lib/api.ts';
import { UNREACHABLE } from '../lib/auth-errors.ts';

const STILL_SIGNED_IN = 'You are still signed in: the server did not answer. Try again.';

interface InvitationView {
  workspace: string;
  role: TenantRole;
  email: string;
  state: InvitationState;
  expiresAt: string;
  inviterName: string;
  signedInAs: string | null;
  needsName: boolean;
  signIn: { emailCode: boolean; google: boolean };
}

const ENDED: Record<Exclude<InvitationState, 'pending'>, { title: string; body: string }> = {
  accepted: {
    title: 'This invitation was already used',
    body: 'If it was you, sign in to open the workspace.',
  },
  revoked: {
    title: 'This invitation was withdrawn',
    body: 'Ask the person who invited you to send a new one.',
  },
  expired: {
    title: 'This invitation has run out',
    body: 'Invitations work for 48 hours. Ask for a new one.',
  },
};

/**
 * Where an invitation link lands. It says who invited whom to what, then lets the invited person
 * sign in (or create their account) with that address and join. Someone signed in as another
 * address is told so and can switch.
 */
export function InvitePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState<{
    id: string;
    invitation: InvitationView | null;
    error: string;
    /** The server did not answer, or faulted: the link may be fine, so the page offers to try again. */
    retry: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');

  const load = useCallback(
    (isActive: () => boolean = () => true) =>
      apiFetch<InvitationView>(`/api/invitations/${id}`).then(
        (invitation) => {
          if (isActive()) setView({ id, invitation, error: '', retry: false });
        },
        (e: unknown) => {
          if (!isActive()) return;
          const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429;
          setView({
            id,
            invitation: null,
            error: e instanceof ApiError && refused ? e.message : '',
            retry: !refused,
          });
        },
      ),
    [id],
  );

  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => {
      active = false;
    };
  }, [load]);

  // The sign-in page opens with the invited address filled in: only that address can accept.
  const signIn = (email: string) =>
    navigate(`/login?next=${encodeURIComponent(`/invite/${id}`)}`, { state: { email } });

  const accept = async () => {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/api/invitations/${id}/accept`, {
        method: 'POST',
        body: JSON.stringify(name.trim() ? { name: name.trim() } : {}),
      });
      // A full load, so the console starts in the workspace just joined.
      window.location.assign('/cases');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : UNREACHABLE);
      setBusy(false);
    }
  };

  const switchAccount = async (email: string) => {
    setBusy(true);
    setError('');
    if (await signOut()) return void signIn(email);
    setError(STILL_SIGNED_IN);
    setBusy(false);
  };

  if (!view || view.id !== id) {
    return (
      <Frame testId="invite-loading" title="Invitation">
        <div role="status" className="mt-8 flex items-center justify-center gap-2 text-[13px] text-ink-500">
          <Loader2 className="animate-spin" size={16} aria-hidden /> Opening your invitation…
        </div>
      </Frame>
    );
  }
  const inv = view.invitation;
  if (!inv && view.retry) {
    return (
      <Frame testId="invite-unavailable" title="Invitation">
        <WifiOff className="mt-6 text-ink-500" size={26} aria-hidden />
        <h1 className="mt-3 text-[20px] font-semibold tracking-tight text-ink-950">
          We could not open the invitation
        </h1>
        <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
          The server did not answer. Your link may be fine: check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => {
            setView(null);
            void load();
          }}
          data-testid="invite-retry"
          className="btn-press mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
        >
          <RotateCw size={15} aria-hidden /> Try again
        </button>
      </Frame>
    );
  }
  if (!inv) {
    return (
      <Frame testId="invite-not-found" title="Invitation">
        <MailX className="mt-6 text-ink-500" size={26} aria-hidden />
        <h1 className="mt-3 text-[20px] font-semibold tracking-tight text-ink-950">
          This link does not work
        </h1>
        <p className="body-pretty mt-1 text-[13.5px] leading-relaxed text-ink-500">
          {view.error} Check you copied all of it, or ask the person who invited you to send a new one.
        </p>
        <button
          type="button"
          onClick={() => navigate('/login')}
          data-testid="invite-not-found-sign-in"
          className="btn-press mt-6 w-full rounded-xl border border-border py-2.5 text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Go to sign in
        </button>
      </Frame>
    );
  }
  if (inv.state !== 'pending') {
    const ended = ENDED[inv.state];
    return (
      <Frame testId={`invite-${inv.state}`} title="Invitation">
        <Clock className="mt-6 text-ink-500" size={26} aria-hidden />
        <h1 className="mt-3 text-[20px] font-semibold tracking-tight text-ink-950">{ended.title}</h1>
        <p className="mt-1 text-[13.5px] text-ink-500">{ended.body}</p>
        <button
          type="button"
          onClick={() => navigate('/login')}
          data-testid="invite-go-sign-in"
          className="btn-press mt-6 w-full rounded-xl border border-border py-2.5 text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Go to sign in
        </button>
      </Frame>
    );
  }

  const otherAccount = inv.signedInAs && inv.signedInAs.toLowerCase() !== inv.email.toLowerCase();
  return (
    <Frame testId="invite-page" title={`Join ${inv.workspace}`}>
      <span className="mt-7 flex size-11 items-center justify-center rounded-2xl bg-brand-soft text-brand">
        <UserPlus size={20} aria-hidden />
      </span>
      <h1 className="heading-balance mt-4 text-[22px] font-semibold tracking-tight text-ink-950">
        Join {inv.workspace}
      </h1>
      <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
        {inv.inviterName} invited <span className="font-medium text-ink-800">{inv.email}</span> to join as{' '}
        {ROLE_COPY[inv.role].label.toLowerCase()}.
      </p>
      <div className="mt-5 rounded-xl bg-surface-2 p-3.5 text-[13px]">
        <p className="font-medium text-ink-900">{ROLE_COPY[inv.role].label}</p>
        <p className="mt-0.5 text-ink-500">{ROLE_COPY[inv.role].description}</p>
      </div>

      {error && (
        <FormNotice kind="error" testId="invite-error">
          {error}
        </FormNotice>
      )}

      {otherAccount ? (
        <div className="mt-6" data-testid="invite-other-account">
          <p className="text-[13px] text-ink-600">
            You are signed in as {inv.signedInAs}. Sign in as {inv.email} to accept.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void switchAccount(inv.email)}
            aria-busy={busy}
            data-testid="invite-switch-account"
            className="btn-press mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white enabled:hover:bg-ink-800 disabled:opacity-60"
          >
            {busy && <Loader2 size={15} className="animate-spin" aria-hidden />}
            {busy ? 'Signing out…' : 'Sign out and switch'}
          </button>
        </div>
      ) : inv.signedInAs ? (
        <form
          className="mt-6"
          onSubmit={(e) => {
            e.preventDefault();
            void accept();
          }}
        >
          {inv.needsName && (
            <div className="mb-4">
              <TextField
                label="Your name"
                testId="invite-name"
                name="name"
                autoComplete="name"
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                hint="How your teammates will see you."
              />
            </div>
          )}
          <button
            type="submit"
            disabled={busy || (inv.needsName && !name.trim())}
            aria-busy={busy}
            data-testid="invite-accept"
            className="btn-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white enabled:hover:bg-ink-800 disabled:opacity-60"
          >
            {busy ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden /> Joining…
              </>
            ) : (
              <>
                Join {inv.workspace} <ArrowRight size={15} aria-hidden />
              </>
            )}
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            onClick={() => signIn(inv.email)}
            data-testid="invite-sign-in"
            className="btn-press mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
          >
            <span className="min-w-0 truncate">Continue as {inv.email}</span>
            <ArrowRight size={15} className="shrink-0" aria-hidden />
          </button>
          <p className="mt-2.5 text-center text-[12px] text-ink-500">
            {inv.signIn.emailCode
              ? 'No account yet? A code sent to that address creates one.'
              : 'Sign in with the Google account for that address.'}
          </p>
        </>
      )}
    </Frame>
  );
}

/** Someone signed in who belongs to no workspace yet, instead of a loop back to sign-in. */
/**
 * A signed-in person who belongs to no workspace. On a server that takes sign-ups they can start
 * their own; anywhere, an invitation brings them into someone else's.
 */
export function NoWorkspacePage() {
  const navigate = useNavigate();
  const [signUpOpen, setSignUpOpen] = useState(false);
  const [leaving, setLeaving] = useState<'idle' | 'busy' | 'failed'>('idle');

  useEffect(() => {
    let active = true;
    apiFetch<{ signUpOpen?: boolean }>('/api/setup/status')
      .then((s) => {
        if (active) setSignUpOpen(Boolean(s.signUpOpen));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <Frame testId="no-workspace" title="No workspace yet">
      <h1 className="mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
        {signUpOpen ? 'Create your workspace' : 'You are not in a workspace yet'}
      </h1>
      <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
        {signUpOpen
          ? 'A workspace holds your cases, flows and team. Start one now, or open an invitation link if a colleague sent you one.'
          : 'Open the invitation link you were emailed, or ask an admin of your workspace to invite this address.'}
      </p>
      {signUpOpen && (
        <button
          type="button"
          onClick={() => navigate('/new-workspace')}
          data-testid="no-workspace-create"
          className="btn-press mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
        >
          Create a workspace <ArrowRight size={15} aria-hidden />
        </button>
      )}
      <button
        type="button"
        disabled={leaving === 'busy'}
        aria-busy={leaving === 'busy'}
        onClick={() => {
          setLeaving('busy');
          void signOut().then((left) => (left ? window.location.assign('/login') : setLeaving('failed')));
        }}
        data-testid="no-workspace-sign-out"
        className={`btn-press w-full rounded-xl border border-border py-2.5 text-[13.5px] font-medium text-ink-800 enabled:hover:bg-ink-50 disabled:opacity-60 ${
          signUpOpen ? 'mt-2.5' : 'mt-6'
        }`}
      >
        {leaving === 'busy' ? 'Signing out…' : 'Sign out'}
      </button>
      {leaving === 'failed' && (
        <FormNotice kind="error" testId="no-workspace-sign-out-error">
          {STILL_SIGNED_IN}
        </FormNotice>
      )}
    </Frame>
  );
}
