import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WORKSPACE_HEADER } from '@openkyc/core';
import { loadServerConfig } from './config.ts';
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

  it('lets a console on a trusted origin name the workspace it shows', async () => {
    const preflight = await t.request('/api/v1/cases', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://verify.openkyc.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': `content-type,${WORKSPACE_HEADER}`,
      },
    });
    expect(preflight.headers.get('access-control-allow-headers')?.toLowerCase()).toContain(WORKSPACE_HEADER);
  });
});

describe('writes to the sign-in routes from another site', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  // Better Auth on its own answered this with 200, so its routes need the same check.
  it('are refused too', async () => {
    const { tenantId } = await t.createTenant('Abara Payments');
    const { cookie } = await t.signInMember(tenantId, 'admin');
    const res = await t.request('/api/auth/sign-out', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error?: string }).error).toBe('cross_origin');
  });
});

describe('trusted origins', () => {
  it('are written as a browser sends them, whatever the configured spelling', () => {
    const { trustedOrigins } = loadServerConfig({
      APP_ENV: 'production',
      APP_URL: 'https://Verify.OpenKYC.dev:443/console?deployment=1',
      TRUSTED_ORIGINS:
        'https://Admin.OpenKYC.dev:443/, http://intranet.example:8080/console, https://*.partner.example, https://app.example:844?, null',
      BETTER_AUTH_SECRET: 'a-very-long-unique-random-production-secret-string-0001',
      OPENKYC_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
      DATABASE_URL: 'postgres://openkyc:unused@127.0.0.1:5439/unused',
    });
    expect(trustedOrigins).toEqual([
      'https://verify.openkyc.dev',
      'https://admin.openkyc.dev',
      'http://intranet.example:8080',
      // Better Auth patterns are kept as written; `null`, which any page can send, is never trusted.
      'https://*.partner.example',
      'https://app.example:844?',
    ]);
  });
});
