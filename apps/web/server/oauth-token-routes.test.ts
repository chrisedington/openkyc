import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accounts } from '@openkyc/db';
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

describe('OAuth token routes', () => {
  it('does not expose stored provider credentials to a browser session', async () => {
    const { tenantId } = await t.createTenant('Invented OAuth Studio');
    const { cookie, userId } = await t.signInMember(tenantId, 'owner');
    const accountId = 'test_google_account';
    await t.testDb.runtime.db.insert(accounts).values({
      id: accountId,
      accountId: 'fictional-google-subject',
      providerId: 'google',
      userId,
      idToken: 'fictional-id-token',
    });
    for (const path of ['/api/auth/get-access-token', '/api/auth/refresh-token']) {
      const response = await t.request(
        path,
        withAuth(
          { cookie },
          { method: 'POST', body: { accountId }, headers: { origin: t.server.config.appUrl } },
        ),
      );
      expect(response.status).toBe(404);
    }
  });
});
