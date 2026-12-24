import { roleLabel } from '@openkyc/core/browser';
import { MailCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { CopyButton } from '../CopyButton.tsx';
import { attempt } from './failures.ts';
import type { PendingInvitation, TeamAccess } from './team-types.ts';
import { SettingsCard } from './ui.tsx';

/**
 * Invitations nobody has accepted yet. With none there is nothing to show: the form above is what
 * makes one, so the section stays away rather than repeat it.
 */
export function TeamInvitations({
  invitations,
  access,
  onWithdrawn,
}: {
  invitations: PendingInvitation[];
  access: TeamAccess;
  onWithdrawn: (id: string) => void;
}) {
  if (invitations.length === 0) return null;
  return (
    <SettingsCard
      icon={MailCheck}
      title={
        <>
          Waiting to join <span className="tabular font-normal text-ink-500">{invitations.length}</span>
        </>
      }
      description="Invited, and not joined yet. Each link works once, for the address it was sent to."
      testId="team-invitations"
    >
      <ul className="divide-y divide-border border-t border-border">
        {invitations.map((invitation) => (
          <li
            key={invitation.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3.5"
            data-testid={`team-invitation-${invitation.id}`}
          >
            <div className="min-w-0 flex-1 basis-56">
              <p className="truncate text-[13.5px] font-medium text-ink-950">{invitation.email}</p>
              <p className="mt-0.5 text-[12px] text-ink-500">
                {roleLabel(invitation.role)} · invited by {invitation.inviterName} ·{' '}
                <span title={formatMoment(invitation.expiresAt)}>
                  runs out {timeAgo(invitation.expiresAt)}
                </span>
              </p>
            </div>
            {access.isAdmin && (
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                <CopyButton
                  text={invitation.inviteUrl}
                  testId={`team-invitation-copy-${invitation.id}`}
                  label="Copy link"
                />
                <ConfirmAction
                  label="Withdraw"
                  ariaLabel={`Withdraw the invitation for ${invitation.email}`}
                  question="Their link stops working."
                  confirmLabel="Withdraw"
                  busyLabel="Withdrawing…"
                  keepLabel="Keep it"
                  run={() =>
                    attempt(
                      () => apiFetch(`/api/v1/team/invitations/${invitation.id}/revoke`, { method: 'POST' }),
                      'The invitation was not withdrawn. Try again.',
                      access.onStepUpNeeded,
                    ).then(() => onWithdrawn(invitation.id))
                  }
                  testId={`team-invitation-revoke-${invitation.id}`}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </SettingsCard>
  );
}
