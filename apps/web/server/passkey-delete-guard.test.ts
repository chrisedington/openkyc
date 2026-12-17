import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

describe('passkey deletion', () => {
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
