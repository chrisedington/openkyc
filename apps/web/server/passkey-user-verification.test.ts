import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_MEMBER_PASSWORD, createTestServer, type TestServer } from './test-harness.ts';

describe('passkey user verification', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('asks for user verification when registering and signing in', async () => {
    const { tenantId } = await t.createTenant('Specimen Freight');
    const { cookie } = await t.signInMember(tenantId, 'reviewer');
    const confirmed = await t.request('/api/security/confirm', {
      method: 'POST',
      headers: { origin: t.server.config.appUrl, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'password', password: TEST_MEMBER_PASSWORD }),
    });
    expect(confirmed.status).toBe(200);

    const registration = await t.request('/api/auth/passkey/generate-register-options', {
      headers: { origin: t.server.config.appUrl, cookie },
    });
    expect(registration.status).toBe(200);
    expect(await registration.json()).toMatchObject({
      authenticatorSelection: { userVerification: 'required' },
    });

    const authentication = await t.request('/api/auth/passkey/generate-authenticate-options', {
      headers: { origin: t.server.config.appUrl },
    });
    expect(authentication.status).toBe(200);
    expect(await authentication.json()).toMatchObject({ userVerification: 'required' });
  });
});
