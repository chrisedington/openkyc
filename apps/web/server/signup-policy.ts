import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, gt, sql } from 'drizzle-orm';
import { invitations, type OpenKycDb } from '@openkyc/db';
import type { RegistrationMode } from './config.ts';

const setupClaimGrant = new AsyncLocalStorage<true>();

/** Runs `fn` with permission to create the first owner account, after the setup token was used. */
export function withSetupClaimGrant<T>(fn: () => Promise<T>): Promise<T> {
  return setupClaimGrant.run(true, fn);
}

const REFUSALS = {
  registration_invite_only: 'This server is invite only. Ask an administrator to invite you.',
  registration_closed: 'This server is not accepting new accounts.',
  email_unverified: 'New accounts start with a code emailed to you, which proves the address is yours.',
} as const;

export class SignUpRefused extends Error {
  constructor(readonly code: keyof typeof REFUSALS) {
    super(REFUSALS[code]);
  }
}

/**
 * Decides whether a new account may be created, whatever the sign-in method (password, email
 * code, Google or passkey): the first-owner claim, open registration, or a pending invitation
 * for that email address. An invitation is only good for someone who has proved they own the
 * mailbox, by an emailed code or a verified Google address; anyone could type the address into
 * a password sign-up form. Open registration asks the same: an account made for someone else's
 * address, with a password its maker knows, would be waiting for them when they signed up.
 */
export async function assertSignUpAllowed(
  db: OpenKycDb,
  registrationMode: RegistrationMode,
  user: { email: string; emailVerified: boolean },
): Promise<void> {
  if (setupClaimGrant.getStore()) return;
  if (registrationMode === 'true') throw new SignUpRefused('registration_closed');
  if (registrationMode === 'false') {
    if (!user.emailVerified) throw new SignUpRefused('email_unverified');
    return;
  }
  if (!user.emailVerified) throw new SignUpRefused('registration_invite_only');
  const email = user.email;

  const [invite] = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        sql`lower(${invitations.email}) = ${email.trim().toLowerCase()}`,
        eq(invitations.status, 'pending'),
        gt(invitations.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!invite) throw new SignUpRefused('registration_invite_only');
}
