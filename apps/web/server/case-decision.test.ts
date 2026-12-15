import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checks, getOrCreateTenantDek, jobs, webhooks, withTenant } from '@openkyc/db';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

interface DecisionView {
  status: string;
  state: string;
  externalRef: string | null;
  metadata: Record<string, unknown>;
  checks: { kind: string; status: string; reasonCodes: string[] }[];
}

describe('reading a case decision and hearing about status changes', () => {
  let api: ApiFixture;

  beforeAll(async () => {
    api = await createApiFixture();
    await withTenant(api.runtime.db, api.tenantA, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, api.runtime.crypto, api.tenantA);
      await tx.insert(webhooks).values({
        id: `wh_${randomUUID().slice(0, 8)}`,
        tenantId: api.tenantA,
        url: 'https://hooks.example.com/openkyc',
        encryptedSecret: api.runtime.crypto.encryptString(dek, api.tenantA, 'whsec_test'),
        events: ['case.status_changed'],
      });
    });
  });

  afterAll(async () => {
    await api?.drop();
  });

  const decisionOf = async (key: string, id: string) => {
    const res = await api.call(key, 'GET', `/api/v1/cases/${id}/decision`);
    return { status: res.status, body: (await res.json()) as DecisionView };
  };

  it('returns statuses and codes, never the applicant’s details', async () => {
    const created = await api.createKycCase(api.keyA, {
      externalRef: 'acct_3003',
      metadata: { accountId: 'acct_3003' },
    });
    await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx.insert(checks).values({
        id: `chk_${randomUUID().slice(0, 8)}`,
        tenantId: api.tenantA,
        caseId: created.id,
        kind: 'id_document',
        label: 'Identity document',
        status: 'review',
        detail: 'Name on the document reads ANNA MARIA ERIKSSON.',
        warnings: ['Document number L898902C3 is a specimen.'],
        reasonCodes: ['NOT_A_REAL_CODE'],
      }),
    );

    const { status, body } = await decisionOf(api.keyA, created.id);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      status: 'awaiting_applicant',
      state: 'awaiting_applicant',
      externalRef: 'acct_3003',
      metadata: { accountId: 'acct_3003' },
      checks: [{ kind: 'id_document', status: 'review', reasonCodes: [] }],
    });
    const text = JSON.stringify(body);
    for (const personal of ['Anna', 'ERIKSSON', '1974', 'L898902C3']) expect(text).not.toContain(personal);
  });

  it('never shows one workspace another’s case', async () => {
    const created = await api.createKycCase(api.keyA);
    expect((await decisionOf(api.keyB, created.id)).status).toBe(404);
  });

  it('queues one signed event per status change, with the business’s own references', async () => {
    const created = await api.createKycCase(api.keyA, {
      externalRef: 'acct_4004',
      metadata: { accountId: 'acct_4004' },
    });
    const withdraw = await api.call(api.keyA, 'POST', `/api/v1/cases/${created.id}/withdraw`, {
      reason: 'The applicant asked to start again.',
    });
    expect(withdraw.status).toBe(200);

    const queued = await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(and(eq(jobs.caseId, created.id), eq(jobs.type, 'webhook.deliver'))),
    );
    expect(queued).toHaveLength(1);
    expect(queued[0]?.payload['body']).toMatchObject({
      id: expect.stringMatching(/^evt_/),
      event: 'case.status_changed',
      caseId: created.id,
      externalRef: 'acct_4004',
      metadata: { accountId: 'acct_4004' },
      previousStatus: 'awaiting_applicant',
      status: 'withdrawn',
      state: 'withdrawn',
      trigger: 'withdrawn',
    });
    expect(JSON.stringify(queued[0]?.payload)).not.toContain('Anna');
  });
});
