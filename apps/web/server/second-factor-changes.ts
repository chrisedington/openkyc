import { APIError } from 'better-auth/api';
import type { OpenKycDb } from '@openkyc/db';
import { hasRecentStepUp } from './middleware.ts';

/** Better Auth's endpoints that set up, show, replace or remove someone's second factor. */
export const SECOND_FACTOR_CHANGES: ReadonlySet<string> = new Set([
  '/two-factor/enable',
  '/two-factor/disable',
  '/two-factor/get-totp-uri',
  '/two-factor/generate-backup-codes',
]);

export const SECOND_FACTOR_OFF = '/two-factor/disable';
export const SECOND_FACTOR_SET_UP = '/two-factor/enable';

/** The code a change to the second factor is refused with until the person confirms it is them. */
export const STEP_UP_REQUIRED = 'STEP_UP_REQUIRED';

/**
 * Better Auth asks someone who has a password for it before each change to their second factor.
 * Someone without one signs in with an emailed code or a passkey, so they confirm it is them first,
 * as for the console's other changes that matter. Otherwise a session left open on a shared
 * computer could turn their second factor off, read its secret, or make new recovery codes.
 */
export async function refuseUnconfirmedChange(
  db: OpenKycDb,
  who: { userId: string; sessionId: string; hasPassword: boolean },
): Promise<void> {
  if (who.hasPassword || (await hasRecentStepUp(db, who))) return;
  throw new APIError('FORBIDDEN', { message: 'Confirm it is you to continue.', code: STEP_UP_REQUIRED });
}
