import { ROLE_COPY, ROLES_BY_ACCESS, type TenantRole } from '@openkyc/core/browser';
import { Loader2, MailPlus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { CopyButton } from '../CopyButton.tsx';
import { attempt } from './failures.ts';
import type { Team, TeamAccess } from './team-types.ts';
import { BTN_PRIMARY, HINT, InlineError, INPUT, LABEL, SettingsCard } from './ui.tsx';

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

const CODE = 'rounded bg-surface-2 px-1 font-mono text-[11.5px] text-ink-700';

/** Invites one address to the workspace in a role, and hands over the link when no email went out. */
export function TeamInviteForm({
  team,
  access,
  onInvited,
}: {
  team: Team;
  access: TeamAccess;
  onInvited: () => void;
}) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TenantRole>('reviewer');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Pressed before confirming: said until they confirm, and no longer.
  const [askedUnconfirmed, setAskedUnconfirmed] = useState(false);
  const shown =
    error ||
    (askedUnconfirmed && !access.stepUpOk
      ? 'Confirm it is you first, at the top of this page. Then send the invitation.'
      : '');
  const [sent, setSent] = useState<{ email: string; inviteUrl: string; emailed: boolean } | null>(null);
  const ids = useId();

  if (!access.isAdmin) {
    return (
      <p className="surface-card p-4 text-[13px] leading-relaxed text-ink-600" data-testid="team-not-admin">
        Only owners and admins can invite people or change roles. Ask one of them if someone needs access.
      </p>
    );
  }
  if (!team.signIn.emailCode && !team.signIn.google) {
    return (
      <SettingsCard
        icon={MailPlus}
        title="Invite someone"
        description="Someone you invite proves they own their address with a code sent by email, or with Google. This server has neither yet, so no one could accept an invitation."
        testId="team-invite-unavailable"
      >
        <p className="body-pretty px-5 pb-5 text-[12.5px] leading-relaxed text-ink-600">
          Set <code className={CODE}>SMTP_HOST</code> to send email, or{' '}
          <code className={CODE}>GOOGLE_CLIENT_ID</code> and{' '}
          <code className={CODE}>GOOGLE_CLIENT_SECRET</code> for Google sign-in, then restart. The
          self-hosting guide has the details.
        </p>
      </SettingsCard>
    );
  }

  const roleChoices = ROLES_BY_ACCESS.filter((r) => access.isOwner || r !== 'owner');
  const alone = team.members.length === 1 && team.invitations.length === 0;

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setError('');
    setSent(null);
    setAskedUnconfirmed(!access.stepUpOk);
    if (!access.stepUpOk) {
      access.onStepUpNeeded();
      return;
    }
    setSending(true);
    try {
      const address = email.trim().toLowerCase();
      const res = await attempt(
        () =>
          apiFetch<{ inviteUrl: string; emailed: boolean }>('/api/v1/team/invitations', {
            method: 'POST',
            body: JSON.stringify({ email: address, role }),
          }),
        'The invitation was not sent. Try again.',
        access.onStepUpNeeded,
      );
      setSent({ email: address, ...res });
      setEmail('');
      onInvited();
    } catch (e) {
      setError(e instanceof Error ? e.message : '');
    } finally {
      setSending(false);
    }
  };

  return (
    <SettingsCard
      icon={MailPlus}
      title="Invite someone"
      description={
        alone
          ? 'It is just you so far. Invite a senior reviewer, so a case that needs a second approval can get one.'
          : team.signIn.emailed
            ? 'They get an email with a link that works for 48 hours. Only that address can use it.'
            : 'You get a link to pass on, which works for 48 hours. Only that address can use it.'
      }
      testId="team-invite-form"
    >
      <form onSubmit={(event) => void invite(event)} className="space-y-3 px-5 pb-5">
        <div className="grid gap-x-2 gap-y-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end">
          <div className="min-w-0">
            <label htmlFor={`${ids}-email`} className={LABEL}>
              Email address
            </label>
            <input
              id={`${ids}-email`}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              data-testid="team-invite-email"
              className={`${INPUT} mt-1.5 w-full`}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor={`${ids}-role`} className={LABEL}>
              Role
            </label>
            <select
              id={`${ids}-role`}
              value={role}
              onChange={(e) => setRole(e.target.value as TenantRole)}
              aria-describedby={`${ids}-role-help`}
              data-testid="team-invite-role"
              className={`${INPUT} mt-1.5 w-full`}
            >
              {roleChoices.map((r) => (
                <option key={r} value={r}>
                  {ROLE_COPY[r].label}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={sending || !email.trim()}
            aria-busy={sending}
            data-testid="team-invite-submit"
            className={BTN_PRIMARY}
          >
            {sending && <Loader2 size={14} className="animate-spin" aria-hidden />}
            {sending ? 'Sending…' : 'Send invitation'}
          </button>
        </div>
        <p
          id={`${ids}-role-help`}
          className={`${HINT} body-pretty max-w-[88ch]`}
          data-testid="team-invite-role-help"
        >
          <span className="font-medium text-ink-700">{ROLE_COPY[role].label}:</span>{' '}
          {ROLE_COPY[role].description}
          {!access.stepUpOk && ' Inviting needs you to confirm it is you first, at the top of this page.'}
        </p>
        {shown && <InlineError testId="team-error">{shown}</InlineError>}
        {sent && (
          <div
            role="status"
            className="fade-in rounded-xl border border-approved/20 bg-approved-soft p-3.5 text-[13px]"
            data-testid="team-invite-sent"
          >
            <p className="font-medium text-ink-950">
              {sent.emailed ? `Invitation emailed to ${sent.email}.` : `Invitation ready for ${sent.email}.`}
            </p>
            <p className="body-pretty mt-0.5 leading-relaxed text-ink-700">
              {sent.emailed
                ? 'If it does not arrive, you can pass them this link yourself.'
                : handOver(team.signIn, sent.email)}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 basis-48 truncate rounded-lg bg-white px-2.5 py-1.5 font-mono text-[12px] text-ink-700">
                {sent.inviteUrl}
              </code>
              <CopyButton text={sent.inviteUrl} testId="team-invite-copy" label="Copy link" />
            </div>
          </div>
        )}
      </form>
    </SettingsCard>
  );
}
