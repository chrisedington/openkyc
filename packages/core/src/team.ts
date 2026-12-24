import { ADMIN_ROLES, type TenantRole } from './types.ts';

/** How each role reads in the console, and what it may do there. */
export const ROLE_COPY: Record<TenantRole, { label: string; description: string }> = {
  owner: { label: 'Owner', description: 'Everything, including adding and removing other owners.' },
  admin: {
    label: 'Admin',
    description: 'Team, settings, API keys and webhooks. Decides cases and gives second approvals.',
  },
  senior_reviewer: { label: 'Senior reviewer', description: 'Decides cases and gives second approvals.' },
  reviewer: { label: 'Reviewer', description: 'Decides cases. A second approval needs someone more senior.' },
  viewer: { label: 'Viewer', description: 'Reads cases and changes nothing.' },
};

/** A role as the console shows it. A role this version does not know is shown as stored. */
export const roleLabel = (role: string): string => ROLE_COPY[role as TenantRole]?.label ?? role;

/** Roles from most to least access, for lists and pickers. */
export const ROLES_BY_ACCESS: readonly TenantRole[] = [
  'owner',
  'admin',
  'senior_reviewer',
  'reviewer',
  'viewer',
];

export const INVITATION_TTL_MS = 48 * 60 * 60 * 1000;

/**
 * An invitation's lifecycle. `pending` is the only state with exits: the person accepts it, an
 * admin revokes it, or its 48 hours run out. Every move goes through `invitationTransition`.
 */
export const INVITATION_STATES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationState = (typeof INVITATION_STATES)[number];
export type InvitationEvent = 'accept' | 'revoke' | 'expire';

const INVITATION_MOVES: Record<InvitationState, Partial<Record<InvitationEvent, InvitationState>>> = {
  pending: { accept: 'accepted', revoke: 'revoked', expire: 'expired' },
  accepted: {},
  revoked: {},
  expired: {},
};

/** The state an event moves an invitation to, or null when it cannot happen from there. */
export function invitationTransition(state: InvitationState, event: InvitationEvent): InvitationState | null {
  return INVITATION_MOVES[state][event] ?? null;
}

/** A stored status read as a state: anything this module does not know is treated as revoked. */
export function invitationStateOf(status: string): InvitationState {
  return (INVITATION_STATES as readonly string[]).includes(status) ? (status as InvitationState) : 'revoked';
}

/** Whether someone with `granter`'s role may invite someone as `role`: admins may, owners only by owners. */
export function canGrantRole(granter: TenantRole, role: TenantRole): boolean {
  return (
    (ADMIN_ROLES as readonly TenantRole[]).includes(granter) && (role !== 'owner' || granter === 'owner')
  );
}

export type TeamRefusal =
  { ok: false; code: 'owner_only'; message: string } | { ok: false; code: 'last_owner'; message: string };

/**
 * Whether someone may give a role, change one, or remove a member. Only an owner touches owners,
 * and a workspace always keeps at least one. `to` is null for a removal.
 */
export function checkMemberChange(input: {
  actorRole: TenantRole;
  from: TenantRole | null;
  to: TenantRole | null;
  ownerCount: number;
}): { ok: true } | TeamRefusal {
  const { actorRole, from, to, ownerCount } = input;
  if ((from === 'owner' || to === 'owner') && actorRole !== 'owner') {
    return { ok: false, code: 'owner_only', message: 'Only an owner can add, change or remove an owner.' };
  }
  if (from === 'owner' && to !== 'owner' && ownerCount <= 1) {
    return {
      ok: false,
      code: 'last_owner',
      message: 'A workspace needs at least one owner. Make someone else an owner first.',
    };
  }
  return { ok: true };
}
