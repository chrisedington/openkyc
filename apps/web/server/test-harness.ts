import { randomUUID } from 'node:crypto';
import { LogMailAdapter } from '@openkyc/adapters';
import { generateApiKey, type ApiScope, type TenantRole } from '@openkyc/core';
import { apiKeys, members, users, withTenant } from '@openkyc/db';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { createServer, type OpenKycServer } from './app.ts';
import { loadServerConfig } from './config.ts';
import { withSetupClaimGrant } from './signup-policy.ts';
import { createTenantWithDefaults } from './tenant-provision.ts';

export const TEST_SETUP_TOKEN = 'test-setup-token-0123456789abcdef';
/** The password every member made by `signInMember` has, for confirming step-up in a test. */
export const TEST_MEMBER_PASSWORD = 'MemberPassphrase2026!';

export interface TestServer {
  server: OpenKycServer;
  testDb: TestDatabase;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  createTenant: (name: string) => Promise<{ tenantId: string; ownerUserId: string }>;
  createApiKey: (tenantId: string, scopes: ApiScope[]) => Promise<string>;
  /** A signed-in member of the tenant: returns the session cookie and the user's ID. */
  signInMember: (tenantId: string, role: TenantRole) => Promise<{ cookie: string; userId: string }>;
  /** Signs in by emailed code, creating the account if there is none: this proves the mailbox. */
  signInByCode: (email: string) => Promise<{ cookie: string; userId: string }>;
  close: () => Promise<void>;
}

/** A server on a fresh database, configured as a production instance would be. */
export async function createTestServer(env: Record<string, string> = {}): Promise<TestServer> {
  const testDb = await createTestDatabase();
  const config = loadServerConfig({
    APP_ENV: 'test',
    APP_URL: 'https://verify.openkyc.dev',
    DATABASE_URL: testDb.url,
    INLINE_WORKER: 'true',
    OPENKYC_SETUP_TOKEN: TEST_SETUP_TOKEN,
    ...env,
  });
  const server = await createServer({ config, runtime: testDb.runtime, skipMigrations: true });

  return {
    server,
    testDb,
    request: (path, init) => Promise.resolve(server.app.request(path, init)),
    async createTenant(name) {
      const ownerUserId = `usr_${randomUUID().slice(0, 12)}`;
      await testDb.runtime.db.insert(users).values({
        id: ownerUserId,
        name: `${name} Owner`,
        email: `${ownerUserId}@example.com`,
        emailVerified: true,
      });
      const tenantId = await createTenantWithDefaults(testDb.runtime, {
        name,
        slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 6)}`,
        ownerUserId,
      });
      return { tenantId, ownerUserId };
    },
    async createApiKey(tenantId, scopes) {
      const key = generateApiKey('test');
      await withTenant(testDb.runtime.db, tenantId, (tx) =>
        tx.insert(apiKeys).values({
          id: `key_${randomUUID().slice(0, 10)}`,
          tenantId,
          name: 'Test key',
          keyPrefix: key.prefix,
          keyHash: key.hash,
          scopes,
        }),
      );
      return key.plaintext;
    },
    async signInMember(tenantId, role) {
      const email = `member-${randomUUID().slice(0, 8)}@example.com`;
      const res = await withSetupClaimGrant(() =>
        server.auth.api.signUpEmail({
          body: { name: 'Test Member', email, password: TEST_MEMBER_PASSWORD },
          asResponse: true,
        }),
      );
      if (!res.ok) throw new Error(`Could not create test member: ${await res.text()}`);
      const { user } = (await res.json()) as { user: { id: string } };
      await testDb.runtime.db.insert(members).values({
        id: `mem_${randomUUID().slice(0, 12)}`,
        organizationId: tenantId,
        userId: user.id,
        role,
      });
      return { cookie: cookieFrom(res), userId: user.id };
    },
    async signInByCode(email) {
      const mail = server.config.mail;
      if (!(mail instanceof LogMailAdapter)) throw new Error('Tests expect the log mailer.');
      await server.auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
      const code = mail.sent.findLast((m) => m.to === email)?.text.match(/code (\d{6})/)?.[1];
      if (!code) throw new Error('No sign-in code was sent.');
      const res = await server.auth.api.signInEmailOTP({ body: { email, otp: code }, asResponse: true });
      if (!res.ok) throw new Error(`Sign-in failed: ${await res.text()}`);
      const { user } = (await res.json()) as { user: { id: string } };
      return { cookie: cookieFrom(res), userId: user.id };
    },
    close: () => testDb.drop(),
  };
}

/** JSON request options with a bearer API key or a session cookie. */
export function withAuth(
  credential: { apiKey: string } | { cookie: string },
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): RequestInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...init.headers };
  if ('apiKey' in credential) headers['Authorization'] = `Bearer ${credential.apiKey}`;
  else headers['Cookie'] = credential.cookie;
  return {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  };
}

/** Turns Set-Cookie response headers into a Cookie request header. */
export function cookieFrom(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}
