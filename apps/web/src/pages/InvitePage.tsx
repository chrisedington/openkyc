import { ROLE_COPY, type InvitationState, type TenantRole } from '@openkyc/core/browser';
import { ArrowRight, Clock, Loader2, MailX, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AuthFrame as Frame } from '../components/AuthFrame.tsx';
import { ApiError, apiFetch, authClient } from '../lib/api.ts';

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
  const [view, setView] = useState<{ id: string; invitation: InvitationView | null; error: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<InvitationView>(`/api/invitations/${id}`).then(
      (invitation) => {
        if (active) setView({ id, invitation, error: '' });
      },
      (e: unknown) => {
        if (active) {
          setView({ id, invitation: null, error: e instanceof ApiError ? e.message : 'Could not open it.' });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [id]);

  const signIn = () => navigate(`/login?next=${encodeURIComponent(`/invite/${id}`)}`);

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
      setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      setBusy(false);
    }
  };

  const switchAccount = async () => {
    setBusy(true);
    await authClient.signOut();
    signIn();
  };

  if (!view || view.id !== id) {
    return (
      <Frame testId="invite-loading">
        <div className="mt-8 flex justify-center text-ink-500">
          <Loader2 className="animate-spin" size={20} />
        </div>
      </Frame>
    );
  }
  const inv = view.invitation;
  if (!inv) {
    return (
      <Frame testId="invite-not-found">
        <MailX className="mt-6 text-ink-500" size={26} />
        <h1 className="mt-3 text-[20px] font-semibold tracking-tight text-ink-950">
          This link does not work
        </h1>
        <p className="mt-1 text-[13.5px] text-ink-500">{view.error} Check you copied all of it.</p>
      </Frame>
    );
  }
  if (inv.state !== 'pending') {
    const ended = ENDED[inv.state];
    return (
      <Frame testId={`invite-${inv.state}`}>
        <Clock className="mt-6 text-ink-500" size={26} />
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
    <Frame testId="invite-page">
      <span className="mt-7 flex size-11 items-center justify-center rounded-2xl bg-brand-soft text-brand">
        <UserPlus size={20} />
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
        <p
          role="alert"
          data-testid="invite-error"
          className="mt-4 rounded-lg bg-declined-soft px-3.5 py-2.5 text-[13px] text-declined"
        >
          {error}
        </p>
      )}

      {otherAccount ? (
        <div className="mt-6" data-testid="invite-other-account">
          <p className="text-[13px] text-ink-600">
            You are signed in as {inv.signedInAs}. Sign in as {inv.email} to accept.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void switchAccount()}
            data-testid="invite-switch-account"
            className="btn-press mt-3 w-full rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
          >
            Sign out and switch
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
              <label htmlFor="invite-name" className="block text-[12px] font-medium text-ink-700">
                Your name
              </label>
              <input
                id="invite-name"
                required
                autoComplete="name"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="invite-name"
                className="mt-1 h-11 w-full rounded-xl border border-border px-3 text-[14px] outline-none focus:border-ink-400"
              />
              <p className="mt-1 text-[12px] text-ink-500">How your teammates will see you.</p>
            </div>
          )}
          <button
            type="submit"
            disabled={busy || (inv.needsName && !name.trim())}
            data-testid="invite-accept"
            className="btn-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" />
            ) : (
              <>
                Join {inv.workspace} <ArrowRight size={15} />
              </>
            )}
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            onClick={signIn}
            data-testid="invite-sign-in"
            className="btn-press mt-6 flex w-full items-center justify-center gap-1.5 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
          >
            Continue as {inv.email} <ArrowRight size={15} />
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
    <Frame testId="no-workspace">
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
          Create a workspace <ArrowRight size={15} />
        </button>
      )}
      <button
        type="button"
        onClick={() => void authClient.signOut().then(() => navigate('/login'))}
        data-testid="no-workspace-sign-out"
        className={`btn-press w-full rounded-xl border border-border py-2.5 text-[13.5px] font-medium text-ink-800 hover:bg-ink-50 ${
          signUpOpen ? 'mt-2.5' : 'mt-6'
        }`}
      >
        Sign out
      </button>
    </Frame>
  );
}
