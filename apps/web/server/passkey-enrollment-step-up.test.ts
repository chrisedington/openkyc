import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, TEST_MEMBER_PASSWORD, type TestServer } from './test-harness.ts';

describe('passkey enrollment confirmation', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('refuses both enrollment steps until the session has a recent identity confirmation', async () => {
    const { tenantId } = await t.createTenant('Specimen Trading');
    const { cookie } = await t.signInMember(tenantId, 'reviewer');
    const headers = { origin: t.server.config.appUrl, cookie };
    const optionsPath = '/api/auth/passkey/generate-register-options';
    const verifyPath = '/api/auth/passkey/verify-registration';
    const verify = () =>
      t.request(verifyPath, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ response: {} }),
      });

    const noOptions = await t.request(optionsPath, { headers });
    expect(noOptions.status).toBe(403);
    expect(await noOptions.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    const noVerify = await verify();
    expect(noVerify.status).toBe(403);
    expect(await noVerify.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });

    const confirm = await t.request('/api/security/confirm', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'password', password: TEST_MEMBER_PASSWORD }),
    });
    expect(confirm.status).toBe(200);
    expect((await t.request(optionsPath, { headers })).status).toBe(200);
    expect((await verify()).status).toBe(400);
  });
});
