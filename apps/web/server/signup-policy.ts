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
 * Whether one more sign-in code may be issued for this address now. Without a limit anyone could
 * have the server email any address, from its domain, as many times as they liked. Each client has
 * its own allowance for an address, so one client cannot use up another's; the cap per address
 * bounds what many clients together can send. Every address is counted alike, so being told to wait
 * says nothing about whether it has an account. The counters keep a key that is held back until its
 * hour ends, so requests for made-up addresses cannot reset it.
 */
export function codeRequestAllowed(
  email: string,
  client: string,
  counts: { perClient: CountOne; perAddress: CountOne },
): boolean {
  const address = email.trim().toLowerCase();
  return counts.perClient(`${client} ${address}`).allowed && counts.perAddress(address).allowed;
}

/**
 * Whether a sign-in code is worth emailing to this address: it has an account, or may create one.
 * Every address within the limits gets a code stored all the same, so trying codes answers alike
 * whoever it names; only the email is held back.
 */
export async function codeUsable(
  db: OpenKycDb,
  registrationMode: RegistrationMode,
  email: string,
): Promise<boolean> {
  const address = email.trim().toLowerCase();
  // Both questions are asked of every address, so the time the answer takes does not depend on
  // which of them settles it.
  const [accounts, mayJoin] = await Promise.all([
    db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${address}`)
      .limit(1),
    assertSignUpAllowed(db, registrationMode, { email: address, emailVerified: true }).then(
      () => true,
      (error: unknown) => {
        if (error instanceof SignUpRefused) return false;
        throw error;
      },
    ),
  ]);
  return accounts.length > 0 || mayJoin;
}
