import { ROLE_COPY, ROLES_BY_ACCESS, type TenantRole } from '@openkyc/core/browser';
import { Check, Copy, Loader2, MailPlus, UserMinus, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiFetch } from '../../lib/api.ts';
import { timeAgo } from '../../lib/time.ts';
import { StatusChip } from '../StatusChip.tsx';

interface TeamMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: TenantRole;
  twoFactorEnabled: boolean;
}

interface PendingInvitation {
  id: string;
  email: string;
  role: TenantRole;
  expiresAt: string;
  inviterName: string;
  inviteUrl: string;
}

interface Team {
  members: TeamMember[];
  invitations: PendingInvitation[];
  /** How an invited person can prove their address here: a code by real email, by the dev log, or Google. */
  signIn: { emailed: boolean; emailCode: boolean; google: boolean };
}

/** What the inviter has to do once the invitation exists but no email went out. */
const handOver = (signIn: Team['signIn'], email: string) => {
  const google = `They sign in with the Google account for ${email}.`;
  if (signIn.emailed) {
    return signIn.google
      ? `The email could not be sent, so pass them this link. ${google}`
      : 'The email could not be sent, so pass them this link. They also need a sign-in code by email, so ask whoever runs this server to check its mail settings first.';
  }
  return signIn.google
    ? `This server does not send email, so pass them this link. ${google}`
    : 'This server does not send email, so pass them this link. Their sign-in code is written to the server log, which a production server never does.';
};

const roleLabel = (role: string) => ROLE_COPY[role as TenantRole]?.label ?? role;

/** A button that copies text and says so for a moment. */
function CopyButton({ text, testId, label = 'Copy link' }: { text: string; testId: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1600);
        });
      }}
      className="btn-press inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-[12px] font-medium text-ink-700 hover:bg-ink-50"
    >
      {copied ? <Check size={13} className="text-approved" /> : <Copy size={13} />}
      {copied ? 'Copied' : label}
    </button>
  );
}

/**
 * Who is in the workspace, who is invited, and the changes between. Inviting and changing roles
 * need the step-up confirmation at the top of Settings; the server enforces every rule shown here.
 */
export function TeamSettings(props: {
  meUserId: string | undefined;
  meRole: string;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
}) {
  const isAdmin = props.meRole === 'owner' || props.meRole === 'admin';
  const isOwner = props.meRole === 'owner';
  const [loaded, setLoaded] = useState<{ version: number; team: Team } | null>(null);
  const team = loaded?.team ?? null;
  const [loadError, setLoadError] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TenantRole>('reviewer');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<{ email: string; inviteUrl: string; emailed: boolean } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    apiFetch<Team>('/api/v1/team')
      .then((next) => {
        if (!active) return;
        setLoaded({ version, team: next });
        setLoadError('');
      })
      .catch((e: unknown) => {
        if (active) setLoadError(e instanceof ApiError ? e.message : 'Could not load the team.');
      });
    return () => {
      active = false;
    };
  }, [version]);

  /** Runs one change, shows its refusal in words, and points to step-up when that is what is missing. */
  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key);
    setError('');
    try {
      await run();
      load();
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code === 'step_up_required') {
        setError('Confirm it is you in the box at the top of this page, then try again.');
        props.onStepUpNeeded();
      } else {
        setError(e instanceof ApiError ? e.message : 'That did not go through. Try again.');
      }
      return false;
    } finally {
      setBusy(null);
    }
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setSent(null);
    await act('invite', async () => {
      const res = await apiFetch<{ inviteUrl: string; emailed: boolean }>('/api/v1/team/invitations', {
        method: 'POST',
        body: JSON.stringify({ email, role }),
      });
      setSent({ email: email.trim().toLowerCase(), ...res });
      setEmail('');
    });
  };

  if (loadError) {
    return (
      <div className="surface-card p-6 text-center" data-testid="team-load-error">
        <p className="text-[13.5px] text-ink-700">{loadError}</p>
        <button
          type="button"
          onClick={load}
          className="btn-press mt-3 rounded-lg border border-border px-3 py-1.5 text-[12.5px] font-medium"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!team) {
    return (
      <div className="surface-card space-y-3 p-5" data-testid="team-loading">
        {[0, 1, 2].map((n) => (
          <div key={n} className="h-10 animate-pulse rounded-lg bg-ink-50" />
        ))}
      </div>
    );
  }

  const roleChoices = ROLES_BY_ACCESS.filter((r) => isOwner || r !== 'owner');
  const alone = team.members.length === 1 && team.invitations.length === 0;
  const owners = team.members.filter((m) => m.role === 'owner').length;

  return (
    <div className="space-y-5" data-testid="team-settings">
      {error && (
        <p
          role="alert"
          data-testid="team-error"
          className="rounded-xl bg-declined-soft px-4 py-2.5 text-[13px] text-declined"
        >
          {error}
        </p>
      )}

      {isAdmin && !team.signIn.emailCode && !team.signIn.google ? (
        <div className="surface-card p-5" data-testid="team-invite-unavailable">
          <div className="flex items-center gap-2 font-semibold text-ink-950">
            <MailPlus size={16} className="text-ink-500" /> Invite someone
          </div>
          <p className="body-pretty mt-1.5 text-[13px] leading-relaxed text-ink-600">
            Someone you invite proves they own their address with a code sent by email, or with Google. This
            server has neither yet, so no one could accept an invitation.
          </p>
          <p className="mt-2 text-[12.5px] text-ink-500">
            Set <code className="rounded bg-surface-2 px-1">SMTP_HOST</code> to send email, or{' '}
            <code className="rounded bg-surface-2 px-1">GOOGLE_CLIENT_ID</code> and{' '}
            <code className="rounded bg-surface-2 px-1">GOOGLE_CLIENT_SECRET</code> for Google sign-in, then
            restart. The self-hosting guide has the details.
          </p>
        </div>
      ) : isAdmin ? (
        <form onSubmit={(e) => void invite(e)} className="surface-card p-5" data-testid="team-invite-form">
          <div className="flex items-center gap-2 font-semibold text-ink-950">
            <MailPlus size={16} className="text-brand" /> Invite someone
          </div>
          <p className="mt-1 text-[12.5px] text-ink-500">
            {alone
              ? 'It is just you so far. Invite a senior reviewer, so a case that needs a second approval can get one.'
              : team.signIn.emailed
                ? 'They get an email with a link that works for 48 hours. Only that address can use it.'
                : 'You get a link to pass on, which works for 48 hours. Only that address can use it.'}
          </p>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              data-testid="team-invite-email"
              className="h-10 flex-1 rounded-xl border border-border px-3 text-[13.5px] outline-none focus:border-ink-400"
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as TenantRole)}
              data-testid="team-invite-role"
              className="h-10 rounded-xl border border-border bg-white px-3 text-[13.5px]"
            >
              {roleChoices.map((r) => (
                <option key={r} value={r}>
                  {ROLE_COPY[r].label}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy === 'invite' || !email.trim()}
              data-testid="team-invite-submit"
              className="btn-press inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[13.5px] font-medium text-white hover:bg-ink-800 disabled:opacity-40"
            >
              {busy === 'invite' ? <Loader2 size={15} className="animate-spin" /> : 'Send invitation'}
            </button>
          </div>
          <p className="mt-2 text-[12px] text-ink-500" data-testid="team-invite-role-help">
            {ROLE_COPY[role].description}
            {!props.stepUpOk && ' Inviting needs you to confirm it is you first, at the top of this page.'}
          </p>
          {sent && (
            <div
              className="fade-in mt-4 rounded-xl bg-approved-soft p-3.5 text-[13px]"
              data-testid="team-invite-sent"
            >
              <p className="font-medium text-ink-950">
                {sent.emailed
                  ? `Invitation emailed to ${sent.email}.`
                  : `Invitation ready for ${sent.email}.`}
              </p>
              {!sent.emailed && <p className="mt-0.5 text-ink-600">{handOver(team.signIn, sent.email)}</p>}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-2.5 py-1.5 text-[12px] text-ink-700">
                  {sent.inviteUrl}
                </code>
                <CopyButton text={sent.inviteUrl} testId="team-invite-copy" />
              </div>
            </div>
          )}
        </form>
      ) : (
        <p className="surface-card p-4 text-[13px] text-ink-500" data-testid="team-not-admin">
          Only owners and admins can invite people or change roles.
        </p>
      )}

      {team.invitations.length > 0 && (
        <section className="surface-card p-5" data-testid="team-invitations">
          <h2 className="font-semibold text-ink-950">Waiting to join ({team.invitations.length})</h2>
          <ul className="mt-3 divide-y divide-border">
            {team.invitations.map((inv) => (
              <li
                key={inv.id}
                className="flex flex-wrap items-center gap-3 py-3 text-[13px]"
                data-testid={`team-invitation-${inv.id}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink-950">{inv.email}</p>
                  <p className="text-[12px] text-ink-500">
                    {roleLabel(inv.role)} · invited by {inv.inviterName} · runs out {timeAgo(inv.expiresAt)}
                  </p>
                </div>
                {isAdmin && (
                  <div className="flex items-center gap-2">
                    <CopyButton text={inv.inviteUrl} testId={`team-invitation-copy-${inv.id}`} />
                    <button
                      type="button"
                      disabled={busy === inv.id}
                      onClick={() =>
                        void act(inv.id, () =>
                          apiFetch(`/api/v1/team/invitations/${inv.id}/revoke`, { method: 'POST' }),
                        )
                      }
                      data-testid={`team-invitation-revoke-${inv.id}`}
                      className="btn-press rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-declined hover:bg-declined-soft disabled:opacity-40"
                    >
                      Withdraw
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="surface-card p-5" data-testid="team-members">
        <h2 className="flex items-center gap-2 font-semibold text-ink-950">
          <Users size={16} className="text-brand" /> Members ({team.members.length})
        </h2>
        <ul className="mt-3 divide-y divide-border">
          {team.members.map((m) => {
            const you = m.userId === props.meUserId;
            // The server refuses to leave a workspace without an owner, so the last one is not offered it.
            const lastOwner = m.role === 'owner' && owners === 1;
            const canEdit = isAdmin && (isOwner || m.role !== 'owner') && !lastOwner;
            return (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-3 py-3 text-[13px]"
                data-testid={`team-member-${m.userId}`}
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12px] font-semibold text-brand">
                  {(m.name || m.email)[0]?.toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink-950">
                    {m.name}
                    {you && <span className="ml-1.5 font-normal text-ink-500">(you)</span>}
                  </p>
                  <p className="truncate text-[12px] text-ink-500">{m.email}</p>
                </div>
                <StatusChip tone={m.twoFactorEnabled ? 'approved' : 'neutral'} size="xs">
                  {m.twoFactorEnabled ? '2FA on' : 'No 2FA'}
                </StatusChip>
                {canEdit ? (
                  <select
                    value={m.role}
                    disabled={busy === m.id}
                    aria-label={`Role for ${m.name}`}
                    onChange={(e) =>
                      void act(m.id, () =>
                        apiFetch(`/api/v1/team/members/${m.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ role: e.target.value }),
                        }),
                      )
                    }
                    data-testid={`team-member-role-${m.userId}`}
                    className="h-8 rounded-lg border border-border bg-white px-2 text-[12.5px]"
                  >
                    {roleChoices.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_COPY[r].label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <StatusChip tone="brand" size="xs">
                    {roleLabel(m.role)}
                  </StatusChip>
                )}
                {canEdit &&
                  (confirmRemove === m.id ? (
                    <span className="fade-in flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void act(m.id, () =>
                            apiFetch(`/api/v1/team/members/${m.id}`, { method: 'DELETE' }),
                          ).then(() => setConfirmRemove(null))
                        }
                        data-testid={`team-member-remove-confirm-${m.userId}`}
                        className="btn-press rounded-lg bg-declined px-2.5 py-1.5 text-[12px] font-medium text-white"
                      >
                        {you ? 'Leave' : 'Remove'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemove(null)}
                        className="btn-press rounded-lg px-2 py-1.5 text-[12px] text-ink-500 hover:bg-ink-50"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemove(m.id)}
                      aria-label={`Remove ${m.name}`}
                      data-testid={`team-member-remove-${m.userId}`}
                      className="btn-press rounded-lg p-1.5 text-ink-500 hover:bg-declined-soft hover:text-declined"
                    >
                      <UserMinus size={15} />
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
