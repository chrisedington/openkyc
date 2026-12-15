import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CONSENT_NOTICE_VERSION } from '@openkyc/core';
import { auditEvents, evidence, withTenant } from '@openkyc/db';
import { createApiFixture, fixturePhoto, type ApiFixture } from './api-test-fixture.ts';

// The hosted flow tells the person what it will take and why, and takes nothing until they agree.

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

interface Flow {
  consent: {
    given: boolean;
    noticeSha256: string;
    notice: { title: string; lead: string; collects: string[]; paragraphs: string[]; agreement: string };
  };
}

const flowOf = async (token: string) =>
  (await (await api.server.app.request(`/api/applicant/${token}`)).json()) as Flow;

const post = (token: string, path: string, body: unknown) =>
  api.server.app.request(`/api/applicant/${token}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const consentEntries = (caseId: string) =>
  withTenant(api.runtime.db, api.tenantA, (tx) =>
    tx
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.action, 'applicant.consented'))),
  );

describe('applicant consent', () => {
  it('takes nothing before the person agrees, on every route that takes something', async () => {
    const created = await api.createKycCase(api.keyA, {}, { consent: false });
    const token = created.applicantToken;
    // Every route the server has, so a route added later cannot skip the gate.
    const prefix = '/api/applicant/:token/';
    const taking = [
      ...new Set(
        api.server.app.routes
          .filter((r) => r.method !== 'GET' && r.method !== 'ALL' && r.path.startsWith(prefix))
          .map((r) => `${r.method} ${r.path.slice(prefix.length)}`),
      ),
    ].filter((route) => route !== 'POST consent');
    expect(taking).toEqual(
      expect.arrayContaining([
        'POST documents',
        'POST liveness',
        'POST liveness/:sessionId/frames',
        'POST profile',
        'POST questionnaire',
        'POST registry-lookup',
        'POST submit',
      ]),
    );
    for (const route of taking) {
      const [method, path] = route.split(' ') as [string, string];
      const res = await api.server.app.request(
        `/api/applicant/${token}/${path.replaceAll(/:[a-zA-Z]+/g, 'x')}`,
        { method, headers: { 'content-type': 'application/json' }, body: '{}' },
      );
      expect({ route, status: res.status }).toEqual({ route, status: 403 });
      expect(((await res.json()) as { error: string }).error).toBe('consent_required');
    }
    const upload = await api.uploadDocument(token, 'id_front', fixturePhoto('specimen-passport-photo'));
    expect(upload.status).toBe(403);
    const stored = await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx.select({ id: evidence.id }).from(evidence).where(eq(evidence.caseId, created.id)),
    );
    expect(stored).toHaveLength(0);
  });

  it('says what it takes, names the business and the face, and records the notice agreed to', async () => {
    const created = await api.createKycCase(api.keyA, {}, { consent: false });
    const token = created.applicantToken;
    const flow = await flowOf(token);
    expect(flow.consent.given).toBe(false);
    const { notice } = flow.consent;
    expect(notice.collects).toEqual(
      expect.arrayContaining(['A photo of your identity document', expect.stringContaining('selfie')]),
    );
    expect(notice.paragraphs.join(' ')).toMatch(/biometric data/);
    expect(notice.paragraphs.join(' ')).toMatch(/deleted after \d+ days/);
    expect(notice.agreement).toMatch(/including my face/);

    // A page showing an older notice is sent back to read the current one.
    const stale = await post(token, '/consent', { noticeSha256: '0'.repeat(64) });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: string }).error).toBe('notice_changed');
    expect((await flowOf(token)).consent.given).toBe(false);

    const agreed = await post(token, '/consent', { noticeSha256: flow.consent.noticeSha256 });
    expect(agreed.status).toBe(200);
    // A second tap changes nothing and records nothing more.
    expect((await post(token, '/consent', { noticeSha256: flow.consent.noticeSha256 })).status).toBe(200);
    expect(await consentEntries(created.id)).toEqual([
      {
        metadata: {
          noticeVersion: CONSENT_NOTICE_VERSION,
          noticeSha256: flow.consent.noticeSha256,
          notice: flow.consent.notice,
        },
      },
    ]);
    expect((await flowOf(token)).consent.given).toBe(true);
    const upload = await api.uploadDocument(token, 'id_front', fixturePhoto('specimen-passport-photo'));
    expect(upload.status).toBe(201);
  });

  it('answers an unknown link with not found', async () => {
    const res = await post('not-a-real-token', '/consent', { noticeSha256: '0'.repeat(64) });
    expect(res.status).toBe(404);
  });

  it('is not asked for once the case is closed', async () => {
    const created = await api.createKycCase(api.keyA, {}, { consent: false });
    const withdrawn = await api.call(api.keyA, 'POST', `/api/v1/cases/${created.id}/withdraw`, {
      reason: 'Opened by mistake.',
    });
    expect(withdrawn.status).toBe(200);
    const flow = await flowOf(created.applicantToken);
    const res = await post(created.applicantToken, '/consent', { noticeSha256: flow.consent.noticeSha256 });
    expect(res.status).toBe(400);
    expect(await consentEntries(created.id)).toHaveLength(0);
  });
});
