import { and, eq, like, sql } from 'drizzle-orm';
import { appendAuditEvent } from './audit.ts';
import type { OpenKycDb, TenantTx } from './client.ts';
import { members, sessions, twoFactors, users, verifications } from './schema-auth.ts';

/** Better Auth records each browser trusted to skip the second step under this prefix, valued with the user's ID. */
const TRUSTED_BROWSER = 'trust-device-';

/**
 * Whether signing in asks this person for a second factor. A factor whose code was never confirmed
 * does not count: Better Auth turns this on only once it is.
 */
export async function secondFactorOn(db: OpenKycDb, userId: string): Promise<boolean> {
  const [user] = await db
    .select({ on: users.twoFactorEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return user?.on === true;
}

/**
 * Forgets every browser someone trusted to skip the second step. Better Auth forgets only the one
 * that turns it off, so the others would skip a second factor set up again later.
 */
export async function forgetTrustedBrowsers(db: OpenKycDb | TenantTx, userId: string): Promise<number> {
  const forgotten = await db
    .delete(verifications)
    .where(and(like(verifications.identifier, `${TRUSTED_BROWSER}%`), eq(verifications.value, userId)))
    .returning({ id: verifications.id });
  return forgotten.length;
}

export interface SecondFactorReset {
  userId: string;
  /** False when signing in asked them for no second factor, and nothing was changed. */
  removed: boolean;
  sessionsEnded: number;
  trustedBrowsersForgotten: number;
  workspaces: number;
}

/**
 * Takes away the second factor of someone who has lost both their authenticator app and their
 * recovery codes, for the server's operator. Their sessions end and the browsers they trusted are
 * forgotten, so they sign in again with their first factor alone and can set the app up anew. Each
 * workspace they belong to records it, so its admins can see it happened. Null when no account
 * has that address. Running it again changes nothing until they turn a second factor on again.
 */
export async function resetSecondFactor(db: OpenKycDb, email: string): Promise<SecondFactorReset | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id, on: users.twoFactorEnabled })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
      .limit(1);
    if (!user) return null;
    if (!user.on) {
      return {
        userId: user.id,
        removed: false,
        sessionsEnded: 0,
        trustedBrowsersForgotten: 0,
        workspaces: 0,
      };
    }

    await tx.delete(twoFactors).where(eq(twoFactors.userId, user.id));
    await tx
      .update(users)
      .set({ twoFactorEnabled: false, updatedAt: new Date() })
      .where(eq(users.id, user.id));
    const ended = await tx
      .delete(sessions)
      .where(eq(sessions.userId, user.id))
      .returning({ id: sessions.id });
    const trustedBrowsersForgotten = await forgetTrustedBrowsers(tx, user.id);

    const workspaces = await tx
      .select({ tenantId: members.organizationId })
      .from(members)
      .where(eq(members.userId, user.id));
    for (const { tenantId } of workspaces) {
      await appendAuditEvent(tx, {
        tenantId,
        action: 'team.second_factor_reset',
        actorKind: 'operator',
        reason: "The server's operator removed a member's authenticator app, which they had lost.",
        metadata: { userId: user.id },
      });
    }

    return {
      userId: user.id,
      removed: true,
      sessionsEnded: ended.length,
      trustedBrowsersForgotten,
      workspaces: workspaces.length,
    };
  });
}
