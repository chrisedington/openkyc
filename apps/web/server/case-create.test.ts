import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

describe('creating a case through the API', () => {
  let api: ApiFixture;

  beforeAll(async () => {
    api = await createApiFixture();
  });

  afterAll(async () => {
    await api?.drop();
  });

  it('keeps the return address and metadata, and hands the address to the applicant page', async () => {
    const created = await api.createKycCase(api.keyA, {
      externalRef: 'acct_1001',
      returnUrl: 'https://shop.example.com/onboarding/done',
      metadata: { accountId: 'acct_1001', tier: 2 },
    });
    expect(created.referenceCode).toMatch(/^KYC-[0-9A-Z]{4}-[0-9A-Z]{4}$/);

    const detail = (await (await api.call(api.keyA, 'GET', `/api/v1/cases/${created.id}`)).json()) as {
      case: { returnUrl: string; metadata: Record<string, unknown> };
      subject: { externalRef: string };
    };
    expect(detail.case.returnUrl).toBe('https://shop.example.com/onboarding/done');
    expect(detail.case.metadata).toEqual({ accountId: 'acct_1001', tier: 2 });
    expect(detail.subject.externalRef).toBe('acct_1001');

    const applicant = (await (
      await api.server.app.request(`/api/applicant/${created.applicantToken}`)
    ).json()) as {
      returnUrl: string;
    };
    expect(applicant.returnUrl).toBe('https://shop.example.com/onboarding/done');
  });

  it('answers the create call with the public status', async () => {
    const res = await api.call(api.keyA, 'POST', '/api/v1/cases', {
      subjectType: 'person',
      person: { fullName: 'Anna Maria Eriksson' },
    });
    expect(res.status).toBe(201);
    expect(((await res.json()) as { status: string }).status).toBe('awaiting_applicant');
  });

  it('refuses an insecure return address, nested metadata and a missing profile', async () => {
    const person = { fullName: 'Anna Maria Eriksson' };
    const refused = await Promise.all([
      api.call(api.keyA, 'POST', '/api/v1/cases', {
        subjectType: 'person',
        person,
        returnUrl: 'http://shop.example.com/done',
      }),
      api.call(api.keyA, 'POST', '/api/v1/cases', {
        subjectType: 'person',
        person,
        metadata: { nested: { a: 1 } },
      }),
      api.call(api.keyA, 'POST', '/api/v1/cases', { subjectType: 'person' }),
    ]);
    expect(refused.map((r) => r.status)).toEqual([400, 400, 400]);
  });

  it('gives every case its own reference', async () => {
    const created = await Promise.all(Array.from({ length: 12 }, () => api.createKycCase(api.keyA)));
    expect(new Set(created.map((c) => c.referenceCode)).size).toBe(12);
  });

  it('never shows one workspace a case from another', async () => {
    const created = await api.createKycCase(api.keyA, { metadata: { accountId: 'acct_2002' } });
    const res = await api.call(api.keyB, 'GET', `/api/v1/cases/${created.id}`);
    expect(res.status).toBe(404);
  });
});
