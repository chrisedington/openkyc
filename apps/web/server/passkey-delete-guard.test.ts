import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { accounts, passkeys } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer({
    GOOGLE_CLIENT_ID: 'test-google-client',
    GOOGLE_CLIENT_SECRET: 'test-google-secret',
  });
}, 60_000);

afterAll(async () => {
  await t?.close();
});

afterEach(() => {
  t.server.config.disablePasswordLogin = false;
});

describe('passkey deletion', () => {
  it.each([
    { verifiedSignIn: false, disablePasswordLogin: false, expected: 400 },
    { verifiedSignIn: true, disablePasswordLogin: true, expected: 200 },
  ])(
    'checks the remaining passkey before password removal ($verifiedSignIn)',
    async ({ verifiedSignIn, disablePasswordLogin, expected }) => {
      const { tenantId } = await t.createTenant('Specimen Keys');
      const { cookie, userId } = await t.signInMember(tenantId, 'owner');
      const db = t.testDb.runtime.db;
      const [password] = await db.select().from(accounts).where(eq(accounts.userId, userId));
      if (!password) throw new Error('Expected a password account');
      await db.insert(passkeys).values({
        id: `pk_${userId}`,
        userId,
        publicKey: 'test-public-key',
        credentialID: `key_${userId}`,
        deviceType: 'singleDevice',
        // Legacy keys can already have a nonzero counter without ever verifying the user.
        counter: 12,
        verifiedSignIn,
      });
      t.server.config.disablePasswordLogin = disablePasswordLogin;
      const res = await t.request(
        `/api/security/methods/${password.id}`,
        withAuth({ cookie }, { method: 'DELETE' }),
      );
      expect(res.status).toBe(expected);
      expect(await db.select().from(accounts).where(eq(accounts.userId, userId))).toHaveLength(
        expected === 200 ? 0 : 1,
      );
    },
  );

  it('keeps the last sign-in method behind the local guard', async () => {
    const { tenantId } = await t.createTenant('Invented Passkey Studio');
    const { cookie, userId } = await t.signInMember(tenantId, 'owner');
    const id = 'pk_only_sign_in_method';
    await t.testDb.runtime.db.insert(passkeys).values({
      id,
      userId,
      publicKey: 'test-public-key',
      credentialID: 'test-credential-id',
      deviceType: 'singleDevice',
    });
    await t.testDb.runtime.db.delete(accounts).where(eq(accounts.userId, userId));

    const local = await t.request(`/api/security/methods/${id}`, withAuth({ cookie }, { method: 'DELETE' }));
    expect(local.status).toBe(400);

    const direct = await t.request(
      '/api/auth/passkey/delete-passkey',
      withAuth({ cookie }, { method: 'POST', body: { id }, headers: { origin: t.server.config.appUrl } }),
    );
    expect(direct.status).toBe(404);
    const remaining = await t.testDb.runtime.db.select().from(passkeys).where(eq(passkeys.id, id));
    expect(remaining).toHaveLength(1);
  });

  it('does not count a disabled password as a remaining sign-in method', async () => {
    const { tenantId } = await t.createTenant('Invented Disabled Password Studio');
    const { cookie, userId } = await t.signInMember(tenantId, 'owner');
    const id = 'pk_disabled_password';
    await t.testDb.runtime.db.insert(passkeys).values({
      id,
      userId,
      publicKey: 'test-public-key',
      credentialID: 'test-disabled-password-credential-id',
      deviceType: 'singleDevice',
    });
    t.server.config.disablePasswordLogin = true;

    const response = await t.request(
      `/api/security/methods/${id}`,
      withAuth({ cookie }, { method: 'DELETE' }),
    );
    expect(response.status).toBe(400);
    const remaining = await t.testDb.runtime.db.select().from(passkeys).where(eq(passkeys.id, id));
    expect(remaining).toHaveLength(1);
  });

  it('does not let the auth library unlink the last usable account', async () => {
    const { tenantId } = await t.createTenant('Invented Google Account Studio');
    const { cookie, userId } = await t.signInMember(tenantId, 'owner');
    const id = 'google_only_usable_account';
    await t.testDb.runtime.db.insert(accounts).values({
      id,
      accountId: 'fictional-google-subject',
      providerId: 'google',
      userId,
    });
    t.server.config.disablePasswordLogin = true;

    const response = await t.request(
      '/api/auth/unlink-account',
      withAuth(
        { cookie },
        { method: 'POST', body: { accountId: id }, headers: { origin: t.server.config.appUrl } },
      ),
    );
    expect(response.status).toBe(404);
    const remaining = await t.testDb.runtime.db.select().from(accounts).where(eq(accounts.id, id));
    expect(remaining).toHaveLength(1);
  });
});
