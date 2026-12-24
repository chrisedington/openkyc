import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../../lib/api.ts';

export interface TeamMember {
  userId: string;
  role: string;
  name: string | null;
}

/** The workspace's members; null until they load, and if they do not. */
export function useTeam(enabled = true): TeamMember[] | null {
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    apiFetch<{ members: TeamMember[] }>('/api/v1/team').then(
      (team) => {
        if (active) setMembers(team.members);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [enabled]);
  return members;
}

/** Who did something on a case, for the page to name them: "You", their name, or nothing if unknown. */
export type NameOf = (userId: string | null | undefined) => string | undefined;

/**
 * Names for the people a case's decisions and activity point at by ID. Someone who has since left
 * the workspace has no name here, and the page falls back to what kind of actor they were.
 */
export function useNames(myUserId: string | undefined): NameOf {
  const team = useTeam();
  return useMemo(() => {
    const names = new Map((team ?? []).flatMap((m) => (m.name ? [[m.userId, m.name] as const] : [])));
    return (userId) => (!userId ? undefined : userId === myUserId ? 'You' : names.get(userId));
  }, [team, myUserId]);
}
