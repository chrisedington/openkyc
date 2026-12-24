import { ROLE_COPY, ROLES_BY_ACCESS, roleLabel, type TenantRole } from '@openkyc/core/browser';
import { Loader2, UserMinus, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../lib/api.ts';
import { formatMoment, timeAgo } from '../../lib/time.ts';
import { ConfirmAction } from '../ConfirmAction.tsx';
import { StatusChip } from '../StatusChip.tsx';
import { attempt } from './failures.ts';
import { CONFIRM_FIRST, type TeamAccess, type TeamMember } from './team-types.ts';
import { BTN_QUIET, InlineError, INPUT, SettingsCard } from './ui.tsx';

/** A role change that is asked about first: giving Owner, or lowering your own. */
function whyAsk(member: TeamMember, to: TenantRole, you: boolean): string | null {
  if (to === 'owner') {
    return `Make ${member.name || member.email} an owner? Owners can change anyone’s role, yours included, and remove other owners.`;
  }
  if (you) {
    return `Change your own role to ${ROLE_COPY[to].label}? You cannot give yourself more access back: an ${
      member.role === 'owner' ? 'owner' : 'owner or admin'
    } would have to.`;
  }
  return null;
}

/**
 * Everyone in the workspace. An admin changes a role or removes a person from their row; a change
 * to your own row tells the page, because what you may do here has just changed.
 */
export function TeamMembers({
  members,
  meUserId,
  access,
  onChanged,
  onRemoved,
  onOwnRoleChanged,
  onLeft,
}: {
  members: TeamMember[];
  meUserId: string | undefined;
  access: TeamAccess;
  onChanged: () => void;
  onRemoved: (memberId: string) => void;
  onOwnRoleChanged: () => void;
  onLeft: () => void;
}) {
  // One change at a time: each is checked against how many owners there are.
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ memberId: string; to: TenantRole } | null>(null);
  const [failure, setFailure] = useState<{ memberId: string; message: string } | null>(null);
  const keep = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) keep.current?.focus();
  }, [asking]);

  const roleChoices = ROLES_BY_ACCESS.filter((r) => access.isOwner || r !== 'owner');
  const owners = members.filter((m) => m.role === 'owner').length;

  const setRole = async (member: TeamMember, to: TenantRole) => {
    setAsking(null);
    setFailure(null);
    if (!access.stepUpOk) {
      access.onStepUpNeeded();
      setFailure({ memberId: member.id, message: CONFIRM_FIRST });
      return;
    }
    setBusy(member.id);
    try {
      await attempt(
        () =>
          apiFetch(`/api/v1/team/members/${member.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ role: to }),
          }),
        'The role was not changed. Try again.',
        access.onStepUpNeeded,
      );
      onChanged();
      if (member.userId === meUserId) onOwnRoleChanged();
    } catch (e) {
      setFailure({ memberId: member.id, message: e instanceof Error ? e.message : '' });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (member: TeamMember) => {
    setFailure(null);
    if (!access.stepUpOk) {
      access.onStepUpNeeded();
      throw new Error(CONFIRM_FIRST);
    }
    await attempt(
      () => apiFetch(`/api/v1/team/members/${member.id}`, { method: 'DELETE' }),
      member.userId === meUserId ? 'You have not left. Try again.' : 'They were not removed. Try again.',
      access.onStepUpNeeded,
    );
    if (member.userId === meUserId) onLeft();
    else onRemoved(member.id);
  };

  return (
    <SettingsCard
      icon={Users}
      title={
        <>
          Members <span className="tabular font-normal text-ink-500">{members.length}</span>
        </>
      }
      description={
        access.isOwner && owners === 1
          ? 'You are the only owner. To leave or take a lower role, make someone else an owner first: a workspace always keeps one.'
          : 'Everyone who can sign in to this workspace, and what each may do.'
      }
      testId="team-members"
    >
      <ul className="divide-y divide-border border-t border-border">
        {members.map((member) => {
          const you = member.userId === meUserId;
          const name = member.name || member.email;
          // The server refuses to leave a workspace without an owner, so the last one is not offered it.
          const lastOwner = member.role === 'owner' && owners === 1;
          const canEdit = access.isAdmin && (access.isOwner || member.role !== 'owner') && !lastOwner;
          const ask = asking?.memberId === member.id ? asking : null;
          const working = busy === member.id;
          return (
            <li key={member.id} className="px-5 py-3.5" data-testid={`team-member-${member.userId}`}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span
                  className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12.5px] font-semibold text-brand-strong"
                  aria-hidden
                >
                  {name[0]?.toUpperCase()}
                </span>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-[13.5px] font-medium text-ink-950">
                    {name}
                    {you && <span className="ml-1.5 font-normal text-ink-500">(you)</span>}
                  </p>
                  <p className="truncate text-[12px] text-ink-500">
                    {member.name ? `${member.email} · ` : ''}
                    {member.createdAt && (
                      <span title={formatMoment(member.createdAt)}>Joined {timeAgo(member.createdAt)}</span>
                    )}
                  </p>
                </div>
                <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                  <StatusChip tone={member.twoFactorEnabled ? 'approved' : 'neutral'} size="xs">
                    {member.twoFactorEnabled ? 'Two-step sign-in on' : 'Two-step sign-in off'}
                  </StatusChip>
                  {canEdit ? (
                    <span className="inline-flex items-center gap-1.5">
                      {working && (
                        <>
                          <Loader2 size={13} className="animate-spin text-ink-500" aria-hidden />
                          <span className="sr-only" role="status">
                            Saving the role…
                          </span>
                        </>
                      )}
                      <select
                        value={ask?.to ?? member.role}
                        disabled={busy !== null || ask !== null}
                        aria-label={`Role for ${name}`}
                        onChange={(e) => {
                          const to = e.target.value as TenantRole;
                          setFailure(null);
                          if (whyAsk(member, to, you)) setAsking({ memberId: member.id, to });
                          else void setRole(member, to);
                        }}
                        data-testid={`team-member-role-${member.userId}`}
                        className={`${INPUT} !h-9 !px-2 sm:!text-[12.5px]`}
                      >
                        {roleChoices.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_COPY[r].label}
                          </option>
                        ))}
                      </select>
                    </span>
                  ) : (
                    <StatusChip tone="brand" size="xs">
                      {roleLabel(member.role)}
                    </StatusChip>
                  )}
                  {canEdit &&
                    !ask &&
                    (you ? (
                      <ConfirmAction
                        label="Leave"
                        question="Leave this workspace? You lose access at once."
                        confirmLabel="Leave workspace"
                        busyLabel="Leaving…"
                        keepLabel="Stay"
                        run={() => remove(member)}
                        testId={`team-member-remove-${member.userId}`}
                      />
                    ) : (
                      <ConfirmAction
                        ariaLabel={`Remove ${name}`}
                        question={`Remove ${name}? They lose access at once.`}
                        confirmLabel="Remove"
                        busyLabel="Removing…"
                        keepLabel="Keep"
                        run={() => remove(member)}
                        testId={`team-member-remove-${member.userId}`}
                        triggerClassName="flex size-9 items-center justify-center text-ink-500 hover:bg-declined-soft hover:text-declined"
                      >
                        <UserMinus size={15} aria-hidden />
                      </ConfirmAction>
                    ))}
                </div>
              </div>
              {ask && (
                <div
                  className="fade-in mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-review-soft px-3.5 py-2.5"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setAsking(null);
                  }}
                >
                  <p className="body-pretty min-w-0 flex-1 basis-64 text-[12.5px] leading-relaxed text-ink-900">
                    {whyAsk(member, ask.to, you)}
                  </p>
                  <span className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void setRole(member, ask.to)}
                      data-testid={`team-member-role-confirm-${member.userId}`}
                      className="btn-press inline-flex h-9 items-center rounded-xl bg-ink-950 px-3 text-[12.5px] font-medium text-white hover:bg-ink-800"
                    >
                      {ask.to === 'owner' ? 'Make owner' : 'Change my role'}
                    </button>
                    <button
                      ref={keep}
                      type="button"
                      onClick={() => setAsking(null)}
                      data-testid={`team-member-role-cancel-${member.userId}`}
                      className={BTN_QUIET}
                    >
                      Cancel
                    </button>
                  </span>
                </div>
              )}
              {failure?.memberId === member.id &&
                failure.message &&
                !(failure.message === CONFIRM_FIRST && access.stepUpOk) && (
                  <div className="mt-2">
                    <InlineError testId={`team-member-error-${member.userId}`}>{failure.message}</InlineError>
                  </div>
                )}
            </li>
          );
        })}
      </ul>
    </SettingsCard>
  );
}
