import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, gt, sql } from 'drizzle-orm';
import { invitations, users, type OpenKycDb } from '@openkyc/db';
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

/** Codes one client may have sent to one address in an hour. */
export const CODES_PER_ADDRESS_PER_CLIENT_PER_HOUR = 5;
/** Codes one address may be sent in an hour, however many clients ask. */
export const CODES_PER_ADDRESS_PER_HOUR = 20;

type CountOne = (key: string) => { allowed: boolean };

/**
 * Why a sign-in code should not be emailed to this address, or null to send it. A code goes only
 * to an address that has an account or may create one, and only so often: otherwise anyone could
 * have the server email any address, from its domain, as many times as they liked. Each client has
 * its own allowance for an address, so one client cannot use up another's; the cap per address
 * bounds what many clients together can send. Requests are counted first, for every address alike,
 * so being told to wait says nothing about whether the address has an account. The counters keep a
 * key that is held back until its hour ends, so requests for made-up addresses cannot reset it.
 */
export async function codeWithheld(
  db: OpenKycDb,
  registrationMode: RegistrationMode,
  email: string,
  client: string,
  counts: { perClient: CountOne; perAddress: CountOne },
): Promise<'no_account' | 'too_many_codes' | null> {
  const address = email.trim().toLowerCase();
  if (!counts.perClient(`${client} ${address}`).allowed) return 'too_many_codes';
  if (!counts.perAddress(address).allowed) return 'too_many_codes';
  const [account] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${address}`)
    .limit(1);
  if (!account) {
    try {
      await assertSignUpAllowed(db, registrationMode, { email: address, emailVerified: true });
    } catch (error) {
      if (error instanceof SignUpRefused) return 'no_account';
      throw error;
    }
  }
  return null;
}
