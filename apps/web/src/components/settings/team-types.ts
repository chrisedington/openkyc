import type { TenantRole } from '@openkyc/core/browser';

export interface TeamMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: TenantRole;
  twoFactorEnabled: boolean;
  createdAt: string;
}

export interface PendingInvitation {
  id: string;
  email: string;
  role: TenantRole;
  expiresAt: string;
  inviterName: string;
  inviteUrl: string;
}

export interface Team {
  members: TeamMember[];
  invitations: PendingInvitation[];
  /** How an invited person can prove their address here: a code by real email, by the dev log, or Google. */
  signIn: { emailed: boolean; emailCode: boolean; google: boolean };
}

/** What every part of the Team tab needs to make a change. */
export interface TeamAccess {
  isAdmin: boolean;
  isOwner: boolean;
  stepUpOk: boolean;
  onStepUpNeeded: () => void;
}

export const CONFIRM_FIRST = 'Confirm it is you first, at the top of this page. Then try again.';
