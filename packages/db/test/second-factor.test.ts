import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetSecondFactor, verifyAuditLog, withTenant, type DbRuntime } from '../src/index.ts';
import * as schema from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

let testDb: TestDatabase;
let runtime: DbRuntime;
const later = () => new Date(Date.now() + 86_400_000);

/** Someone with an authenticator app turned on, a session and a trusted browser, in `workspaces`. */
async function personWithSecondFactor(email: string, workspaces: string[]): Promise<string> {
  const id = `usr_${randomUUID().slice(0, 8)}`;
  const db = runtime.db;
  await db.insert(schema.users).values({ id, name: 'Test Person', email, twoFactorEnabled: true });
  await db
    .insert(schema.twoFactors)
    .values({ id: randomUUID(), userId: id, secret: 'sealed', backupCodes: 'sealed', verified: true });
  await db
    .insert(schema.sessions)
    .values({ id: randomUUID(), token: randomUUID(), userId: id, expiresAt: later() });
  await db
    .insert(schema.verifications)
    .values({ id: randomUUID(), identifier: `trust-device-${randomUUID()}`, value: id, expiresAt: later() });
  for (const organizationId of workspaces) {
    await db
      .insert(schema.members)
      .values({ id: randomUUID(), organizationId, userId: id, role: 'reviewer' });
  }
  return id;
}

async function workspace(): Promise<string> {
  const id = `org_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(schema.organizations).values({ id, name: 'Reset Workspace', slug: id });
  return id;
}

const countOf = async (userId: string) => {
  const db = runtime.db;
  const [user] = await db
    .select({ on: schema.users.twoFactorEnabled })
    .from(schema.users)
    .where(eq(schema.users.id, userId));
  return {
    on: user?.on,
    factors: (await db.select().from(schema.twoFactors).where(eq(schema.twoFactors.userId, userId))).length,
    sessions: (await db.select().from(schema.sessions).where(eq(schema.sessions.userId, userId))).length,
    trusted: (await db.select().from(schema.verifications).where(eq(schema.verifications.value, userId)))
      .length,
  };
};

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
});

afterAll(async () => {
  await testDb?.drop();
});

describe("the operator's reset of a second factor", () => {
  it('takes it away from that person alone, ends their sessions and records it in each of their workspaces', async () => {
    const [north, south] = [await workspace(), await workspace()];
    const them = await personWithSecondFactor('nadia.haddad@example.com', [north, south]);
    const colleague = await personWithSecondFactor('tomas.reyes@example.com', [north]);

    const reset = await resetSecondFactor(runtime.db, '  Nadia.Haddad@Example.com ');
    expect(reset).toEqual({
      userId: them,
      removed: true,
      sessionsEnded: 1,
      trustedBrowsersForgotten: 1,
      workspaces: 2,
    });
    expect(await countOf(them)).toEqual({ on: false, factors: 0, sessions: 0, trusted: 0 });
    expect(await countOf(colleague)).toEqual({ on: true, factors: 1, sessions: 1, trusted: 1 });

    for (const tenantId of [north, south]) {
      const entries = await runtime.db
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.tenantId, tenantId));
      expect(entries).toEqual([
        expect.objectContaining({
          action: 'team.second_factor_reset',
          actorKind: 'operator',
          reason: expect.stringContaining('authenticator app'),
          metadata: { userId: them },
        }),
      ]);
      expect(await withTenant(runtime.db, tenantId, (tx) => verifyAuditLog(tx, tenantId))).toMatchObject({
        valid: true,
      });
    }
  });

  it('changes nothing when run again before they turn a second factor back on', async () => {
    const north = await workspace();
    const them = await personWithSecondFactor('ines.carvalho@example.com', [north]);
    await resetSecondFactor(runtime.db, 'ines.carvalho@example.com');
    // Signed in again with their first factor alone, before the operator's retry.
    await runtime.db
      .insert(schema.sessions)
      .values({ id: randomUUID(), token: randomUUID(), userId: them, expiresAt: later() });

    expect(await resetSecondFactor(runtime.db, 'ines.carvalho@example.com')).toEqual({
      userId: them,
      removed: false,
      sessionsEnded: 0,
      trustedBrowsersForgotten: 0,
      workspaces: 0,
    });
    expect(await countOf(them)).toEqual({ on: false, factors: 0, sessions: 1, trusted: 0 });
    const entries = await runtime.db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.tenantId, north));
    expect(entries).toHaveLength(1);
  });

  it('changes nothing when no account has the address', async () => {
    expect(await resetSecondFactor(runtime.db, 'nobody@example.com')).toBeNull();
  });
});
