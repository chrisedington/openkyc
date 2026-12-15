import { describe, expect, it } from 'vitest';
import {
  INVITATION_STATES,
  ROLES_BY_ACCESS,
  ROLE_COPY,
  TENANT_ROLES,
  canGrantRole,
  checkMemberChange,
  invitationStateOf,
  invitationTransition,
} from '../src/index.ts';

describe('invitation lifecycle', () => {
  it('leaves pending only by accepting, revoking or running out, and never leaves a final state', () => {
    expect(invitationTransition('pending', 'accept')).toBe('accepted');
    expect(invitationTransition('pending', 'revoke')).toBe('revoked');
    expect(invitationTransition('pending', 'expire')).toBe('expired');
    for (const state of INVITATION_STATES.filter((s) => s !== 'pending')) {
      for (const event of ['accept', 'revoke', 'expire'] as const) {
        expect(invitationTransition(state, event)).toBeNull();
      }
    }
  });

  it('reads an unknown stored status as revoked, so it can never be accepted', () => {
    expect(invitationStateOf('canceled')).toBe('revoked');
    expect(invitationTransition(invitationStateOf('rejected'), 'accept')).toBeNull();
  });
});

describe('member changes', () => {
  it('lets only an owner touch an owner', () => {
    expect(
      checkMemberChange({ actorRole: 'admin', from: 'reviewer', to: 'owner', ownerCount: 1 }),
    ).toMatchObject({
      code: 'owner_only',
    });
    expect(checkMemberChange({ actorRole: 'admin', from: 'owner', to: null, ownerCount: 3 })).toMatchObject({
      code: 'owner_only',
    });
    expect(
      checkMemberChange({ actorRole: 'admin', from: 'reviewer', to: 'senior_reviewer', ownerCount: 1 }),
    ).toEqual({
      ok: true,
    });
    expect(checkMemberChange({ actorRole: 'owner', from: 'reviewer', to: 'owner', ownerCount: 1 })).toEqual({
      ok: true,
    });
  });

  it('always keeps one owner', () => {
    expect(
      checkMemberChange({ actorRole: 'owner', from: 'owner', to: 'admin', ownerCount: 1 }),
    ).toMatchObject({
      code: 'last_owner',
    });
    expect(checkMemberChange({ actorRole: 'owner', from: 'owner', to: null, ownerCount: 1 })).toMatchObject({
      code: 'last_owner',
    });
    expect(checkMemberChange({ actorRole: 'owner', from: 'owner', to: null, ownerCount: 2 })).toEqual({
      ok: true,
    });
  });

  it('lets admins grant roles, and only owners grant owner', () => {
    expect(canGrantRole('admin', 'senior_reviewer')).toBe(true);
    expect(canGrantRole('admin', 'owner')).toBe(false);
    expect(canGrantRole('owner', 'owner')).toBe(true);
    expect(canGrantRole('senior_reviewer', 'viewer')).toBe(false);
  });

  it('describes every role', () => {
    expect([...ROLES_BY_ACCESS].toSorted()).toEqual([...TENANT_ROLES].toSorted());
    for (const role of TENANT_ROLES) expect(ROLE_COPY[role].label.length).toBeGreaterThan(0);
  });
});
