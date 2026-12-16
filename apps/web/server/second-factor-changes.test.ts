import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts, twoFactors, users, verifications } from '@openkyc/db';
import { STEP_UP_REQUIRED } from './second-factor-changes.ts';
import { authenticatorCode } from './test-authenticator.ts';
import { cookieFrom, createTestServer, TEST_MEMBER_PASSWORD, type TestServer } from './test-harness.ts';

const CHANGES = [
  '/api/auth/two-factor/enable',
  '/api/auth/two-factor/get-totp-uri',
  '/api/auth/two-factor/generate-backup-codes',
  '/api/auth/two-factor/disable',
];

describe('changes to the second factor', () => {
  let t: TestServer;
  const post = (path: string, cookie: string, body: unknown = {}) =>
    t.server.app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: t.server.config.appUrl, cookie },
      body: JSON.stringify(body),
    });
  const confirm = (cookie: string, body: unknown) => post('/api/security/confirm', cookie, body);
  const stateOf = async (userId: string) => {
    const db = t.testDb.runtime.db;
    const [user] = await db.select({ on: users.twoFactorEnabled }).from(users).where(eq(users.id, userId));
    const factors = await db.select().from(twoFactors).where(eq(twoFactors.userId, userId));
    return { on: user?.on, factors: factors.length };
  };
  /** A browser this person trusted to skip the second step, as Better Auth records one. */
  const trustBrowser = async (userId: string) => {
    const identifier = `trust-device-${randomUUID()}`;
    await t.testDb.runtime.db.insert(verifications).values({
      id: randomUUID(),
      identifier,
      value: userId,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    return identifier;
  };
  const trusted = async (identifier: string) =>
    (
      await t.testDb.runtime.db
        .select({ id: verifications.id })
        .from(verifications)
        .where(eq(verifications.identifier, identifier))
    ).length === 1;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('wait, for someone without a password, until they confirm it is them', async () => {
    const { tenantId } = await t.createTenant('Lindqvist Freight');
    // A member who signs in by emailed code or passkey has no password.
    const { cookie, userId } = await t.signInMember(tenantId, 'reviewer');
    await t.testDb.runtime.db
      .delete(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')));

    for (const path of CHANGES) {
      const refused = await post(path, cookie);
      expect(refused.status, path).toBe(403);
      expect(await refused.json(), path).toMatchObject({ code: STEP_UP_REQUIRED });
    }
    expect(await stateOf(userId)).toEqual({ on: false, factors: 0 });

    // Confirmed by a recent sign-in, they set the app up without a password.
    expect((await confirm(cookie, { method: 'recent_sign_in' })).status).toBe(200);
    const enabled = await post('/api/auth/two-factor/enable', cookie);
    expect(enabled.status).toBe(200);
    const { totpURI } = (await enabled.json()) as { totpURI: string };
    const secret = new URL(totpURI).searchParams.get('secret') ?? '';
    const activated = await post('/api/auth/two-factor/verify-totp', cookie, {
      code: authenticatorCode(secret),
    });
    expect(activated.status).toBe(200);
    expect(await stateOf(userId)).toEqual({ on: true, factors: 1 });

    // Turning it on replaces the session, and the confirmation went with the one it was given in.
    const replaced = cookieFrom(activated);
    expect(replaced).not.toBe('');
    expect((await post('/api/auth/two-factor/generate-backup-codes', replaced)).status).toBe(403);
    expect((await confirm(replaced, { method: 'recent_sign_in' })).status).toBe(200);
    const codes = await post('/api/auth/two-factor/generate-backup-codes', replaced);
    expect(codes.status).toBe(200);
    expect(((await codes.json()) as { backupCodes: string[] }).backupCodes).toHaveLength(10);

    // Turning it off forgets every browser they trusted, and nobody else's.
    const theirs = [await trustBrowser(userId), await trustBrowser(userId)];
    const { userId: someoneElse } = await t.signInMember(tenantId, 'reviewer');
    const another = await trustBrowser(someoneElse);
    const off = await post('/api/auth/two-factor/disable', replaced);
    expect(off.status).toBe(200);
    expect(await stateOf(userId)).toEqual({ on: false, factors: 0 });
    expect(await Promise.all(theirs.map(trusted))).toEqual([false, false]);
    expect(await trusted(another)).toBe(true);
  });

  it('forget, as it is set up from off, the browsers trusted before, and show it off until confirmed', async () => {
    const { tenantId } = await t.createTenant('Okafor Shipping');
    const { cookie, userId } = await t.signInMember(tenantId, 'admin');
    // Left over from before, as when a sign-in renewed its trust while the app was being turned off.
    const left = await trustBrowser(userId);
    const { userId: someoneElse } = await t.signInMember(tenantId, 'reviewer');
    const another = await trustBrowser(someoneElse);

    const enabled = await post('/api/auth/two-factor/enable', cookie, { password: TEST_MEMBER_PASSWORD });
    expect(enabled.status).toBe(200);
    expect(await trusted(left)).toBe(false);
    expect(await trusted(another)).toBe(true);

    // Set up but not confirmed with a code, signing in does not ask for it, so Settings shows it off.
    expect(await stateOf(userId)).toEqual({ on: false, factors: 1 });
    const me = await t.server.app.request('/api/security/me', {
      headers: { cookie: cookieFrom(enabled) || cookie },
    });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { security: { twoFactorEnabled: boolean } }).security.twoFactorEnabled).toBe(
      false,
    );
  });

  it('still ask someone with a password for it, confirmed or not', async () => {
    const { tenantId } = await t.createTenant('Achterberg Logistics');
    const { cookie, userId } = await t.signInMember(tenantId, 'admin');
    expect((await confirm(cookie, { method: 'password', password: TEST_MEMBER_PASSWORD })).status).toBe(200);

    const withoutPassword = await post('/api/auth/two-factor/enable', cookie);
    expect(withoutPassword.status).toBe(400);
    expect(await stateOf(userId)).toEqual({ on: false, factors: 0 });
    const withPassword = await post('/api/auth/two-factor/enable', cookie, {
      password: TEST_MEMBER_PASSWORD,
    });
    expect(withPassword.status).toBe(200);
  });
});
