import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// Session cookies are SameSite=Lax, so a page on a sibling subdomain can still send them with a
// plain-text form post. Writes are refused unless the page that sent them is one of this server's.

describe('writes from another site', () => {
  let t: TestServer;
  let cookie: string;
  let apiKey: string;

  beforeAll(async () => {
    t = await createTestServer();
    const { tenantId } = await t.createTenant('Okonkwo Lending');
    ({ cookie } = await t.signInMember(tenantId, 'admin'));
    apiKey = await t.createApiKey(tenantId, ['cases:write']);
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  const errorOf = async (res: Response) => ((await res.json()) as { error?: string }).error;

  it('refuses a signed-in write sent by a page on another origin, even as plain text', async () => {
    for (const origin of ['https://evil.openkyc.dev', 'https://attacker.example', 'null']) {
      const res = await t.request('/api/v1/cases', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'text/plain' },
        body: JSON.stringify({ kind: 'kyc' }),
      });
      expect(res.status).toBe(403);
      expect(await errorOf(res)).toBe('cross_origin');
    }
  });

  it('lets the console write, reads from anywhere, and clients that are not pages', async () => {
    const fromConsole = await t.request(
      '/api/v1/cases',
      withAuth({ cookie }, { method: 'POST', body: {}, headers: { Origin: 'https://verify.openkyc.dev' } }),
    );
    expect(await errorOf(fromConsole)).not.toBe('cross_origin');

    const read = await t.request(
      '/api/v1/cases',
      withAuth({ cookie }, { headers: { Origin: 'https://attacker.example' } }),
    );
    expect(read.status).toBe(200);

    const fromIntegration = await t.request(
      '/api/v1/cases',
      withAuth({ apiKey }, { method: 'POST', body: {} }),
    );
    expect(await errorOf(fromIntegration)).not.toBe('cross_origin');
  });
});
