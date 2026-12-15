import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RetentionSummary } from '@openkyc/core';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The Data retention page counts what one workspace holds; only an admin runs removal early.

let t: TestServer;

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  return {
    key: await t.createApiKey(tenantId, ['*']),
    admin: (await t.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await t.signInMember(tenantId, 'reviewer')).cookie,
  };
}

async function closedCase(key: string): Promise<void> {
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: key },
      { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Applicant' } } },
    ),
  );
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  const withdrawn = await t.request(
    `/api/v1/cases/${id}/withdraw`,
    withAuth({ apiKey: key }, { method: 'POST', body: { reason: 'The applicant asked to stop.' } }),
  );
  expect(withdrawn.status).toBe(200);
}

const run = (auth: { cookie: string } | { apiKey: string }) =>
  t.request('/api/v1/retention/purge', withAuth(auth, { method: 'POST', body: {} }));

const summaryOf = async (cookie: string) =>
  (await (await t.request('/api/v1/retention', withAuth({ cookie }))).json()) as RetentionSummary;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('GET /api/v1/retention', () => {
  it('counts only the signed-in workspace, with each policy’s two periods', async () => {
    const a = await workspace('Retention Summary A');
    const b = await workspace('Retention Summary B');
    await closedCase(a.key);
    await closedCase(a.key);

    const mine = await summaryOf(a.admin);
    expect(mine).toMatchObject({ closedCasesHoldingData: 2, closedCasesDueThisMonth: 0, filesStored: 0 });
    expect(mine.policies.find((p) => p.slug === 'kyc-standard')).toEqual(
      expect.objectContaining({ documentImagesDays: 90, extractedDataDays: 1825, subjectType: 'person' }),
    );
    expect(await summaryOf(b.admin)).toMatchObject({ closedCasesHoldingData: 0 });
    // A reviewer reads it too; an integration's key does not.
    expect(await summaryOf(a.reviewer)).toMatchObject({ closedCasesHoldingData: 2 });
    expect((await t.request('/api/v1/retention', withAuth({ apiKey: a.key }))).status).toBe(403);
  });

  it('lets only an admin queue removal now', async () => {
    const a = await workspace('Retention Purge');
    expect((await run({ cookie: a.reviewer })).status).toBe(403);
    expect((await run({ apiKey: a.key })).status).toBe(403);
    expect((await run({ cookie: a.admin })).status).toBe(200);
  });
});
