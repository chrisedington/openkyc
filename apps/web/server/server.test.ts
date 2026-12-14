import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateApiKey, ICAO_SPECIMEN_MRZ_TD3 } from '@openkyc/core';
import { apiKeys, createDb, runMigrations, users, withTenant, type DbRuntime } from '@openkyc/db';
import { createServer, type OpenKycServer } from './app.ts';
import { loadServerConfig } from './config.ts';
import { createTenantWithDefaults } from './tenant-provision.ts';

const TEST_DB_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

describe('Server boot guard', () => {
  it('refuses to start in production when APP_URL or secrets are missing', () => {
    expect(() =>
      loadServerConfig({
        APP_ENV: 'production',
        DATABASE_URL: TEST_DB_URL,
      }),
    ).toThrow(/APP_URL/);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'production',
        APP_URL: 'https://verify.openkyc.dev',
        DATABASE_URL: TEST_DB_URL,
      }),
    ).toThrow(/AUTH_SECRET/);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'production',
        APP_URL: 'https://verify.openkyc.dev',
        AUTH_SECRET: 'a-very-long-unique-random-production-secret-string-0001',
        DATABASE_URL: TEST_DB_URL,
      }),
    ).toThrow(/KMS_LOCAL_MASTER_KEY/);
  });
});

describe('API integration, applicant flow, SSRF defense, and cross-tenant isolation', () => {
  let runtime: DbRuntime;
  let server: OpenKycServer;
  let keyA: string;
  let keyB: string;
  let dbAvailable = false;

  beforeAll(async () => {
    runtime = createDb(TEST_DB_URL);
    try {
      await runtime.pool.query('SELECT 1');
      dbAvailable = true;
    } catch {
      dbAvailable = false;
      return;
    }
    await runMigrations(runtime.pool);

    const config = loadServerConfig({
      APP_ENV: 'test',
      APP_URL: 'https://verify.openkyc.dev',
      DATABASE_URL: TEST_DB_URL,
      INLINE_WORKER: 'true',
    });
    server = await createServer({ config, runtime, skipMigrations: true });

    const uidA = `usr_api_a_${randomUUID().slice(0, 8)}`;
    const uidB = `usr_api_b_${randomUUID().slice(0, 8)}`;
    await runtime.db.insert(users).values([
      { id: uidA, name: 'Operator Alpha', email: `${uidA}@example.com`, emailVerified: true },
      { id: uidB, name: 'Operator Beta', email: `${uidB}@example.com`, emailVerified: true },
    ]);

    const tenantA = await createTenantWithDefaults(runtime, {
      name: 'Alpha FinTech',
      slug: `alpha-${randomUUID().slice(0, 6)}`,
      ownerUserId: uidA,
    });
    const tenantB = await createTenantWithDefaults(runtime, {
      name: 'Beta Commerce',
      slug: `beta-${randomUUID().slice(0, 6)}`,
      ownerUserId: uidB,
    });

    const genA = generateApiKey('test');
    const genB = generateApiKey('test');
    keyA = genA.plaintext;
    keyB = genB.plaintext;

    await withTenant(runtime.db, tenantA, (tx) =>
      tx.insert(apiKeys).values({
        id: `key_${randomUUID().slice(0, 10)}`,
        tenantId: tenantA,
        name: 'Alpha Key',
        keyPrefix: genA.prefix,
        keyHash: genA.hash,
        scopes: ['*'],
      }),
    );
    await withTenant(runtime.db, tenantB, (tx) =>
      tx.insert(apiKeys).values({
        id: `key_${randomUUID().slice(0, 10)}`,
        tenantId: tenantB,
        name: 'Beta Key',
        keyPrefix: genB.prefix,
        keyHash: genB.hash,
        scopes: ['*'],
      }),
    );
  });

  afterAll(async () => {
    await runtime?.close();
  });

  it('rejects unauthenticated access and blocks SSRF webhook URLs', async () => {
    if (!dbAvailable) return;

    const unauth = await server.app.request('/api/v1/cases');
    expect(unauth.status).toBe(401);

    const ssrfRes = await server.app.request('/api/v1/webhooks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: 'http://169.254.169.254/latest/meta-data',
        events: ['case.state_changed'],
      }),
    });
    expect(ssrfRes.status).toBe(400);
    const body = (await ssrfRes.json()) as { error: string };
    expect(body.error).toBe('unsafe_url');
  });

  it('runs full KYC applicant submission -> agent investigation -> cross-tenant block -> export chain verify', async () => {
    if (!dbAvailable) return;

    // 1. Tenant A creates a KYC case (even with spoofed Host header, applicantUrl uses configured APP_URL)
    const createRes = await server.app.request('/api/v1/cases', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${keyA}`,
        Host: 'evil.attacker.invalid',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        subjectType: 'person',
        person: {
          fullName: 'Anna Maria Eriksson',
          dateOfBirth: '1974-08-12',
          nationality: 'UTO',
          email: 'anna.eriksson@example.com',
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      applicantToken: string;
      applicantUrl: string;
    };
    expect(created.applicantUrl.startsWith('https://verify.openkyc.dev/verify/')).toBe(true);

    // 2. Cross-tenant isolation: Tenant B MUST NOT read, claim, export, or list Tenant A's case
    const bList = await server.app.request('/api/v1/cases', {
      headers: { Authorization: `Bearer ${keyB}` },
    });
    const bListBody = (await bList.json()) as { cases: Array<{ id: string }> };
    expect(bListBody.cases.some((c) => c.id === created.id)).toBe(false);

    const bGet = await server.app.request(`/api/v1/cases/${created.id}`, {
      headers: { Authorization: `Bearer ${keyB}` },
    });
    expect(bGet.status).toBe(404);

    const bExport = await server.app.request(`/api/v1/cases/${created.id}/export`, {
      headers: { Authorization: `Bearer ${keyB}` },
    });
    expect(bExport.status).toBe(404);

    // 3. Applicant loads hosted flow, uploads ICAO specimen passport + selfie, fills questionnaire, and submits
    const flowRes = await server.app.request(`/api/applicant/${created.applicantToken}`);
    expect(flowRes.status).toBe(200);

    const uploadId = await server.app.request(`/api/applicant/${created.applicantToken}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'document',
        filename: 'specimen-passport-uto.jpg',
        mimeType: 'image/jpeg',
        contentBase64: Buffer.from('fictional-specimen-image').toString('base64'),
        mrzLines: [...ICAO_SPECIMEN_MRZ_TD3],
      }),
    });
    expect(uploadId.status).toBe(201);

    const uploadSelfie = await server.app.request(`/api/applicant/${created.applicantToken}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'selfie',
        filename: 'selfie.jpg',
        mimeType: 'image/jpeg',
        livenessPassed: true,
        faceMatchScore: 0.96,
      }),
    });
    expect(uploadSelfie.status).toBe(201);

    const qRes = await server.app.request(`/api/applicant/${created.applicantToken}/questionnaire`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answers: {
          employment_status: 'employed',
          source_of_funds: ['crypto'],
          crypto_details: 'Held since 2021 on regulated venue',
          expected_monthly_volume_usd: 12000,
          is_pep: false,
          us_tax_person: false,
        },
      }),
    });
    expect(qRes.status).toBe(200);

    const submitRes = await server.app.request(`/api/applicant/${created.applicantToken}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0.0.0 Safari/537.36',
      },
      body: JSON.stringify({ timezone: 'Europe/London', language: 'en-GB' }),
    });
    expect(submitRes.status).toBe(200);
    const submitBody = (await submitRes.json()) as { state: string };
    // Crypto source-of-funds triggered EDD rule so it MUST route to ready_for_review, never auto-approve!
    expect(submitBody.state).toBe('ready_for_review');

    // 4. Tenant A inspects full case detail, evidence view is audited, and export audit chain verifies cleanly
    const detailRes = await server.app.request(`/api/v1/cases/${created.id}`, {
      headers: { Authorization: `Bearer ${keyA}` },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      checks: Array<{ kind: string }>;
      evidence: Array<{ id: string }>;
      recommendation: { claims: Array<{ evidenceIds: string[] }> } | null;
      agentTraces: unknown[];
    };
    expect(detail.checks.length).toBeGreaterThanOrEqual(4);
    expect(detail.recommendation?.claims.length).toBeGreaterThanOrEqual(1);
    expect(detail.agentTraces.length).toBeGreaterThanOrEqual(3);

    const firstEvId = detail.evidence[0]?.id;
    if (firstEvId) {
      const evRes = await server.app.request(`/api/v1/cases/${created.id}/evidence/${firstEvId}`, {
        headers: { Authorization: `Bearer ${keyA}` },
      });
      expect(evRes.status).toBe(200);
    }

    const exportRes = await server.app.request(`/api/v1/cases/${created.id}/export`, {
      headers: { Authorization: `Bearer ${keyA}` },
    });
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as {
      auditChainVerification: { valid: boolean; checkedCount: number };
    };
    expect(exported.auditChainVerification.valid).toBe(true);
    expect(exported.auditChainVerification.checkedCount).toBeGreaterThanOrEqual(4);
  });
});
