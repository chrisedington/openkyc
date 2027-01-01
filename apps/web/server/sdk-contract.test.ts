import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, signWebhookPayload } from '@openkyc/core';
import { cases, getOrCreateTenantDek, jobs, webhooks, withTenant } from '@openkyc/db';
import { OpenKYCClient, OpenKYCSdkError, verifyWebhook } from '@openkyc/sdk';
import { createApiFixture, fixturePhoto, type ApiFixture } from './api-test-fixture.ts';

// The SDK against the real server, so the two cannot drift apart again.

let api: ApiFixture;
let sdk: OpenKYCClient;

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => (e instanceof OpenKYCSdkError ? { status: e.status, code: e.code } : e),
  );

beforeAll(async () => {
  api = await createApiFixture();
  sdk = new OpenKYCClient({
    baseUrl: 'https://kyc.example.com',
    apiKey: api.keyA,
    fetchImpl: async (input, init) => api.server.app.request(String(input), init),
  });
  await withTenant(api.runtime.db, api.tenantA, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, api.runtime.crypto, api.tenantA);
    await tx.insert(webhooks).values({
      id: `wh_${randomUUID().slice(0, 8)}`,
      tenantId: api.tenantA,
      url: 'https://hooks.example.com/openkyc',
      encryptedSecret: api.runtime.crypto.encryptString(dek, api.tenantA, 'whsec_contract'),
      events: ['case.status_changed'],
    });
  });
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

describe('the SDK against the server', () => {
  it('opens, reads, notes, finds and withdraws a case', async () => {
    const created = await sdk.createCase({
      subjectType: 'person',
      person: { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' },
      externalRef: 'acct_sdk_1',
      returnUrl: 'https://shop.example.com/onboarding/done',
      metadata: { accountId: 'acct_sdk_1' },
    });
    expect(created).toMatchObject({
      status: 'awaiting_applicant',
      referenceCode: expect.stringMatching(/^KYC-/),
    });
    expect(created.applicantUrl).toContain('/verify/');

    const decision = await sdk.getDecision(created.id);
    expect(decision).toMatchObject({
      id: created.id,
      externalRef: 'acct_sdk_1',
      metadata: { accountId: 'acct_sdk_1' },
      status: 'awaiting_applicant',
      checks: [],
      decidedAt: null,
    });

    const page = await sdk.listCases({ externalRef: 'acct_sdk_1' });
    expect(page.cases.map((c) => [c.id, c.status])).toEqual([[created.id, 'awaiting_applicant']]);
    expect(page.nextCursor).toBeNull();

    expect(await sdk.addNote(created.id, 'Opened from the onboarding flow.')).toMatchObject({
      body: 'Opened from the onboarding flow.',
    });

    // Not in the review queue yet: the refusal comes back as a code to branch on.
    expect(
      await refusalOf(
        sdk.recordDecision(created.id, {
          outcome: 'declined',
          reason: 'Not for us.',
          declineReason: 'ACTIVITY_NOT_ACCEPTED',
          decidedBy: 'staff_1',
        }),
      ),
    ).toEqual({ status: 409, code: 'not_ready_for_decision' });

    expect(await sdk.withdrawCase(created.id, 'The customer started again.')).toEqual({
      status: 'withdrawn',
      state: 'withdrawn',
    });
    expect(await refusalOf(sdk.withdrawCase(created.id, 'Again.'))).toEqual({
      status: 409,
      code: 'final_state',
    });
  });

  it('starts the applicant deadline when a case opens and cancels it on withdrawal', async () => {
    const created = await sdk.createCase({ subjectType: 'person', person: { fullName: 'Test Applicant' } });
    const decision = await sdk.getDecision(created.id);
    const timers = () =>
      withTenant(api.runtime.db, api.tenantA, (tx) =>
        tx
          .select()
          .from(jobs)
          .where(
            and(
              eq(jobs.tenantId, api.tenantA),
              eq(jobs.caseId, created.id),
              eq(jobs.type, 'timer.applicant_timeout'),
            ),
          ),
      );
    const [timer] = await timers();
    expect(timer?.status).toBe('queued');
    expect(timer?.runAt.getTime()).toBe(
      Date.parse(decision.createdAt) + DEFAULT_KYC_POLICY.timeouts.applicantHours * 3_600_000,
    );
    await sdk.withdrawCase(created.id, 'Finished elsewhere.');
    expect((await timers()).map((job) => job.status)).toEqual(['cancelled']);
  });

  it('shows externally managed cases without taking ownership of their decisions', async () => {
    const before = await sdk.listQueues();
    const created = await sdk.createCase({
      subjectType: 'person',
      person: { fullName: 'Imported Applicant' },
    });
    await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx
        .update(cases)
        .set({ externalSource: 'Previous service', applicantTokenHash: null, state: 'ready_for_review' })
        .where(and(eq(cases.tenantId, api.tenantA), eq(cases.id, created.id))),
    );
    const listed = await sdk.listCases();
    expect(listed.cases.find((c) => c.id === created.id)?.externalSource).toBe('Previous service');
    expect((await sdk.listQueues()).needsReview).toBe(before.needsReview);
    expect(await refusalOf(sdk.withdrawCase(created.id, 'Already handled.'))).toEqual({
      status: 409,
      code: 'managed_externally',
    });
    expect((await sdk.getDecision(created.id)).state).toBe('ready_for_review');
  });

  it('verifies a delivery exactly as the worker signs it', async () => {
    const created = await sdk.createCase({ subjectType: 'person', person: { fullName: 'Invented Person' } });
    await sdk.withdrawCase(created.id, 'Checking webhooks.');
    const [job] = await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(and(eq(jobs.caseId, created.id), eq(jobs.type, 'webhook.deliver'))),
    );
    const rawBody = JSON.stringify(job?.payload['body']);
    const header = signWebhookPayload('whsec_contract', Math.floor(Date.now() / 1000), rawBody);

    const event = verifyWebhook(rawBody, header, 'whsec_contract');
    expect(event).toMatchObject({
      event: 'case.status_changed',
      caseId: created.id,
      previousStatus: 'awaiting_applicant',
      status: 'withdrawn',
      trigger: 'withdrawn',
      declineReason: null,
    });
    expect(Object.keys(event).toSorted()).toEqual(
      [
        'caseId',
        'declineReason',
        'event',
        'externalRef',
        'id',
        'metadata',
        'occurredAt',
        'previousState',
        'previousStatus',
        'referenceCode',
        'state',
        'status',
        'trigger',
      ].toSorted(),
    );
  });

  it('pages, counts queues and checks a case’s audit chain', async () => {
    const created = await sdk.createCase({
      subjectType: 'person',
      person: { fullName: 'Second Invented Person' },
    });
    const first = await sdk.listCases({ limit: 1 });
    expect(first.cases).toHaveLength(1);
    const second = await sdk.listCases({ limit: 1, cursor: first.nextCursor ?? '' });
    expect(second.cases[0]?.id).not.toBe(first.cases[0]?.id);

    expect(await sdk.listQueues()).toMatchObject({ totalCases: expect.any(Number) });
    expect(await sdk.verifyAuditChain(created.id)).toMatchObject({ valid: true, chainCount: 1 });
    // Every case's chain, and the workspace's own, at once.
    expect(await sdk.verifyAuditChain()).toMatchObject({ valid: true, chainCount: expect.any(Number) });
    expect((await sdk.listAudit(created.id)).events.length).toBeGreaterThan(0);
  });

  it('downloads a photo the applicant sent', async () => {
    const created = await sdk.createCase({ subjectType: 'person', person: { fullName: 'Invented Person' } });
    expect((await api.consent(created.applicantToken)).status).toBe(200);
    const upload = await api.uploadDocument(
      created.applicantToken,
      'id_front',
      fixturePhoto('specimen-passport-photo'),
    );
    expect(upload.status).toBe(201);
    const { document } = (await upload.json()) as { document: { id: string } };

    const file = await sdk.downloadEvidenceFile(created.id, document.id);
    expect(file.contentType).toBe('image/jpeg');
    expect(file.bytes.length).toBeGreaterThan(1000);
    expect(await refusalOf(sdk.downloadEvidenceFile(created.id, 'ev_missing'))).toEqual({
      status: 404,
      code: 'not_found',
    });
  });

  it('keeps a key inside its own workspace', async () => {
    const created = await sdk.createCase({ subjectType: 'person', person: { fullName: 'Invented Person' } });
    const other = new OpenKYCClient({
      baseUrl: 'https://kyc.example.com',
      apiKey: api.keyB,
      fetchImpl: async (input, init) => api.server.app.request(String(input), init),
    });
    expect(await refusalOf(other.getDecision(created.id))).toEqual({ status: 404, code: 'not_found' });
    expect(await refusalOf(other.withdrawCase(created.id, 'Not mine.'))).toEqual({
      status: 404,
      code: 'not_found',
    });
  });
});
