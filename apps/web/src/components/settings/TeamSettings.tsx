import { LoadError, SkeletonList } from '../States.tsx';
import { TeamInvitations } from './TeamInvitations.tsx';
import { TeamInviteForm } from './TeamInviteForm.tsx';
import { TeamMembers } from './TeamMembers.tsx';
import type { Team, TeamAccess } from './team-types.ts';
import { StaleList } from './ui.tsx';
import { useReloadable } from '../../lib/use-reloadable.ts';

/**
 * Who is in the workspace, who is invited, and the changes between. Inviting and changing roles
 * need the step-up confirmation at the top of Settings; the server enforces every rule shown here.
 */
export function TeamSettings(props: {
  meUserId: string | undefined;
  meRole: string;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
  /** This person's own role changed, so what the console lets them do has to be read again. */
  onOwnRoleChanged: () => void;
}) {
  const { data: team, failed, reload, update } = useReloadable<Team>('/api/v1/team');
  const access: TeamAccess = {
    isAdmin: props.meRole === 'owner' || props.meRole === 'admin',
    isOwner: props.meRole === 'owner',
    stepUpOk: props.stepUpOk,
    onStepUpNeeded: props.onStepUpNeeded,
  };

  if (!team) {
    return (
      <div className="surface-card">
        {failed ? (
          <LoadError what="The team" onRetry={reload} testId="team-load-error" />
        ) : (
          <div data-testid="team-loading">
            <p className="sr-only" role="status">
              Loading the team…
            </p>
            <SkeletonList rows={3} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="team-settings">
      <TeamInviteForm team={team} access={access} onInvited={reload} />
      <TeamInvitations
        invitations={team.invitations}
        access={access}
        onWithdrawn={(id) =>
          update((held) => ({ ...held, invitations: held.invitations.filter((i) => i.id !== id) }))
        }
      />
      <TeamMembers
        members={team.members}
        meUserId={props.meUserId}
        access={access}
        onChanged={reload}
        onRemoved={(memberId) =>
          update((held) => ({ ...held, members: held.members.filter((m) => m.id !== memberId) }))
        }
        onOwnRoleChanged={props.onOwnRoleChanged}
        // Out of the workspace, nothing on this page can be read: start again from the front door,
        // which shows the next workspace this person belongs to, or says there is none.
        onLeft={() => window.location.assign('/cases')}
      />
      {failed && (
        <div className="surface-card overflow-hidden [&>p]:border-t-0">
          <StaleList onRetry={reload} testId="team-refresh" />
        </div>
      )}
    </div>
  );
}
