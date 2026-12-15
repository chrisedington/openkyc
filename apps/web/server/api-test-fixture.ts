import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { generateApiKey } from '@openkyc/core';
import { apiKeys, users, withTenant, type DbRuntime } from '@openkyc/db';
import { createTestDatabase } from '@openkyc/db/testing';
import { agreeToNotice } from './applicant-test-helpers.ts';
import { createServer, type OpenKycServer } from './app.ts';
import { loadServerConfig } from './config.ts';
import { createTenantWithDefaults } from './tenant-provision.ts';

/** A fixture photo of an invented person or the ICAO specimen, from the vision package. */
export const fixturePhoto = (name: string): Buffer =>
  readFileSync(new URL(`../../../packages/vision/test/fixtures/${name}.jpg`, import.meta.url));

export interface ApiFixture {
  runtime: DbRuntime;
  server: OpenKycServer;
  /** API keys with every scope for two separate tenants, and those tenants' IDs. */
  keyA: string;
  keyB: string;
  tenantA: string;
  tenantB: string;
  /** Sends a JSON request with an API key. */
  call(key: string, method: string, path: string, body?: unknown): Promise<Response>;
  /**
   * Creates a KYC case for an invented person and returns its id and applicant token. The applicant
   * has agreed to the notice, as the hosted flow requires before it takes anything, unless
   * `consent` is false.
   */
  createKycCase(
    key: string,
    extra?: Record<string, unknown>,
    options?: { consent?: boolean },
  ): Promise<{ id: string; referenceCode: string; applicantToken: string; applicantUrl: string }>;
  /** Agrees to the notice the applicant link shows, as the person would. */
  consent(token: string): Promise<Response>;
  /** Uploads a photo through the applicant's hosted flow, as their browser would. */
  uploadDocument(
    token: string,
    slot: string,
    bytes: Buffer,
    extra?: Record<string, string>,
  ): Promise<Response>;
  drop(): Promise<void>;
}

async function tenantWithKey(runtime: DbRuntime, name: string): Promise<{ key: string; tenantId: string }> {
  const userId = `usr_${randomUUID().slice(0, 10)}`;
  await runtime.db
    .insert(users)
    .values({ id: userId, name: `${name} Operator`, email: `${userId}@example.com`, emailVerified: true });
  const tenantId = await createTenantWithDefaults(runtime, {
    name,
    slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${randomUUID().slice(0, 6)}`,
    ownerUserId: userId,
  });
  const key = generateApiKey('test');
  await withTenant(runtime.db, tenantId, (tx) =>
    tx.insert(apiKeys).values({
      id: `key_${randomUUID().slice(0, 10)}`,
      tenantId,
      name: `${name} key`,
      keyPrefix: key.prefix,
      keyHash: key.hash,
      scopes: ['*'],
    }),
  );
  return { key: key.plaintext, tenantId };
}

/** A server on a fresh database with two tenants, investigating inline. Call `drop` in `afterAll`. */
export async function createApiFixture(): Promise<ApiFixture> {
  const testDb = await createTestDatabase();
  const runtime = testDb.runtime;
  const config = loadServerConfig({
    APP_ENV: 'test',
    APP_URL: 'https://verify.openkyc.dev',
    DATABASE_URL: testDb.url,
    INLINE_WORKER: 'true',
  });
  const server = await createServer({ config, runtime, skipMigrations: true });
  const alpha = await tenantWithKey(runtime, 'Alpha FinTech');
  const beta = await tenantWithKey(runtime, 'Beta Commerce');
  const keyA = alpha.key;
  const keyB = beta.key;
  const call = async (key: string, method: string, path: string, body?: unknown): Promise<Response> =>
    server.app.request(path, {
      method,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  const consent = (token: string) => agreeToNotice((path, init) => server.app.request(path, init), token);

  return {
    runtime,
    server,
    keyA,
    keyB,
    tenantA: alpha.tenantId,
    tenantB: beta.tenantId,
    call,
    async createKycCase(key, extra = {}, { consent: agree = true } = {}) {
      const res = await call(key, 'POST', '/api/v1/cases', {
        subjectType: 'person',
        person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
        ...extra,
      });
      if (res.status !== 201) throw new Error(`Creating a case failed with HTTP ${res.status}`);
      const created = (await res.json()) as {
        id: string;
        referenceCode: string;
        applicantToken: string;
        applicantUrl: string;
      };
      if (agree) {
        const agreed = await consent(created.applicantToken);
        if (agreed.status !== 200)
          throw new Error(`Agreeing to the notice failed with HTTP ${agreed.status}`);
      }
      return created;
    },
    consent,
    uploadDocument(token, slot, bytes, extra = {}) {
      const form = new FormData();
      form.set('slot', slot);
      form.set('file', new File([new Uint8Array(bytes)], 'upload.jpg', { type: 'image/jpeg' }));
      for (const [k, v] of Object.entries(extra)) form.set(k, v);
      return Promise.resolve(
        server.app.request(`/api/applicant/${token}/documents`, { method: 'POST', body: form }),
      );
    },
    drop: () => testDb.drop(),
  };
}
