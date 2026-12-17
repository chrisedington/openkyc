import { DocumentFindingsSchema, FaceFindingsSchema } from '@openkyc/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, fixturePhoto as fixture, type ApiFixture } from './api-test-fixture.ts';
import { agreeToNotice } from './applicant-test-helpers.ts';
import type { OpenKycServer } from './app.ts';
import { loadServerConfig } from './config.ts';

const TEST_DB_URL = 'postgres://openkyc:unused@127.0.0.1:5439/unused';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
    ).toThrow(/BETTER_AUTH_SECRET/);

    expect(() =>
      loadServerConfig({
        APP_ENV: 'production',
        APP_URL: 'https://verify.openkyc.dev',
        BETTER_AUTH_SECRET: 'a-very-long-unique-random-production-secret-string-0001',
        DATABASE_URL: TEST_DB_URL,
      }),
    ).toThrow(/OPENKYC_MASTER_KEY/);
  });
});

describe('API integration, applicant flow, SSRF defense, and cross-tenant isolation', () => {
  let api: ApiFixture;
  let server: OpenKycServer;
  let keyA: string;
  let keyB: string;

  beforeAll(async () => {
    api = await createApiFixture();
    ({ server, keyA, keyB } = api);
  });

  afterAll(async () => {
    await api?.drop();
  });

  /** Runs the liveness challenge with photos of one person: straight, then each side as asked. */
  async function passLiveness(token: string) {
    const started = await server.app.request(`/api/applicant/${token}/liveness`, { method: 'POST' });
    expect(started.status).toBe(201);
    const challenge = (await started.json()) as { id: string; steps: string[] };
    // The person's left is the image's right on an unmirrored camera frame.
    const turned = { left: 'person-a-facing-image-right', right: 'person-a-facing-image-left' } as const;
    const send = async (name: string) => {
      const form = new FormData();
      form.set('frame', new File([new Uint8Array(fixture(name))], 'frame.jpg', { type: 'image/jpeg' }));
      const res = await server.app.request(`/api/applicant/${token}/liveness/${challenge.id}/frames`, {
        method: 'POST',
        body: form,
      });
      expect(res.status).toBe(200);
      return (await res.json()) as { state: string; hint: string; acceptedPose?: string };
    };
    let last = { state: 'active', hint: '' };
    for (const step of challenge.steps) {
      const frames =
        step === 'center'
          ? ['person-a-selfie-front', 'person-a-selfie-front']
          : ['person-a-selfie-front', 'person-a-selfie-front', turned[step as 'left' | 'right']];
      for (const name of frames) {
        last = await send(name);
        await pause(200);
      }
    }
    expect(last).toMatchObject({ state: 'passed', hint: 'done' });
  }

  it('runs full KYC applicant submission -> agent investigation -> cross-tenant block -> export chain verify', async () => {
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

    // 3. Applicant loads the hosted flow and agrees to its notice. Submitting before the steps are
    // done is refused.
    const flowRes = await server.app.request(`/api/applicant/${created.applicantToken}`);
    expect(flowRes.status).toBe(200);
    const agreed = await agreeToNotice(
      (path, init) => server.app.request(path, init),
      created.applicantToken,
    );
    expect(agreed.status).toBe(200);
    const early = await server.app.request(`/api/applicant/${created.applicantToken}/submit`, {
      method: 'POST',
      body: '{}',
    });
    expect(early.status).toBe(400);
    expect(((await early.json()) as { missingSteps: string[] }).missingSteps).toContain('id_document');

    // An API key cannot submit the same incomplete case on the applicant's behalf.
    const forced = await server.app.request(`/api/v1/cases/${created.id}/investigate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${keyA}` },
    });
    expect(forced.status).toBe(400);
    const forcedBody = (await forced.json()) as { error: string; missingSteps: string[] };
    expect(forcedBody).toMatchObject({
      error: 'incomplete',
      missingSteps: expect.arrayContaining(['id_document']),
    });

    // A file that is not an image is refused; extra fields claiming results are ignored.
    const notImage = await api.uploadDocument(
      created.applicantToken,
      'id_front',
      Buffer.from('%PDF-1.7 not a photo'),
    );
    expect(notImage.status).toBe(422);
    const passport = await api.uploadDocument(
      created.applicantToken,
      'id_front',
      fixture('specimen-passport-photo'),
      {
        mrzLines: 'P<UTOCLAIMED',
        livenessPassed: 'true',
      },
    );
    expect(passport.status).toBe(201);
    const { feedback } = (await passport.json()) as {
      feedback: { readable: boolean; found: { mrz: boolean; portrait: boolean } | null };
    };
    expect(feedback.readable).toBe(true);
    expect(feedback.found).toMatchObject({ mrz: true, portrait: true });

    await passLiveness(created.applicantToken);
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
      checks: Array<{
        kind: string;
        status: string;
        detail: string;
        reasonCodes: string[];
        data?: Record<string, unknown>;
      }>;
      evidence: Array<{ id: string }>;
      recommendation: { claims: Array<{ evidenceIds: string[] }> } | null;
      agentTraces: unknown[];
    };
    expect(detail.checks.length).toBeGreaterThanOrEqual(4);
    const check = (kind: string) => detail.checks.find((c) => c.kind === kind);
    // The server read the MRZ itself: the ICAO specimen is recognised and never passes.
    expect(check('id_document')?.status).toBe('review');
    expect(check('id_document')?.detail).toMatch(/specimen/i);
    // The face matched the passport portrait, but a new workspace's policy requires a person
    // to confirm the built-in head turn.
    expect(check('liveness_face')?.status).toBe('review');
    expect(check('liveness_face')?.reasonCodes).toContain('LIVENESS_METHOD_NOT_ACCEPTED');
    const match = check('liveness_face')?.data?.['match'] as { similarity: number } | undefined;
    expect(match?.similarity).toBeGreaterThan(0.5);
    expect(detail.recommendation?.claims.length).toBeGreaterThanOrEqual(1);
    expect(detail.agentTraces.length).toBeGreaterThanOrEqual(3);

    // The console reads the findings through these schemas: what the server stores must parse.
    const documentFindings = DocumentFindingsSchema.parse(check('id_document')?.data);
    expect(documentFindings.comparisons).toContainEqual(
      expect.objectContaining({ field: 'fullName', onDocument: 'ANNA MARIA ERIKSSON', matches: true }),
    );
    expect(FaceFindingsSchema.parse(check('liveness_face')?.data).liveness.status).toBe('passed');

    // What was read from the passport reaches the reviewer, but is stored only sealed.
    const documentNumber = 'L898902C3';
    expect(JSON.stringify(check('id_document')?.data)).toContain(documentNumber);
    const stored = await api.runtime.pool.query<{ row: string }>(
      `select row_to_json(c)::text as row from checks c where case_id = $1
       union all select row_to_json(e)::text from evidence e where case_id = $1`,
      [created.id],
    );
    expect(stored.rows.length).toBeGreaterThan(detail.checks.length);
    for (const { row } of stored.rows) {
      expect(row).not.toContain(documentNumber);
      expect(row.toLowerCase()).not.toContain('eriksson');
    }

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
