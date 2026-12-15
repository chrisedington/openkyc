import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyCaseTransition,
  auditEvents,
  checks,
  getOrCreateTenantDek,
  jobs,
  policies,
  webhooks,
  withTenant,
} from '@openkyc/db';
import { NOTE_MAX_LENGTH, type CaseDecisionView } from '@openkyc/core';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

let api: ApiFixture;

const decisionOf = async (key: string, id: string) => {
  const res = await api.call(key, 'GET', `/api/v1/cases/${id}/decision`);
  return { status: res.status, body: (await res.json()) as CaseDecisionView };
};

const errorOf = async (r: Response) => ({
  status: r.status,
  error: ((await r.json()) as { error: string }).error,
});

const allowDecisions = (apiDecisions: { enabled: boolean; allowApprove: boolean }) =>
  withTenant(api.runtime.db, api.tenantA, async (tx) => {
    const rows = await tx.select().from(policies).where(eq(policies.tenantId, api.tenantA));
    for (const row of rows) {
      await tx
        .update(policies)
        .set({ config: { ...row.config, apiDecisions } })
        .where(and(eq(policies.id, row.id), eq(policies.tenantId, api.tenantA)));
    }
  });

/** A case that has been submitted and investigated, waiting in the review queue. */
const queuedCase = async (key = api.keyA, tenantId = api.tenantA) => {
  const created = await api.createKycCase(key, { externalRef: 'acct_5005' });
  await withTenant(api.runtime.db, tenantId, async (tx) => {
    await applyCaseTransition(
      tx,
      tenantId,
      created.id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    await applyCaseTransition(
      tx,
      tenantId,
      created.id,
      {
        type: 'investigation_completed',
        allChecksPassed: false,
        riskLevel: 'low',
        possibleMatchCount: 0,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
    );
  });
  return created.id;
};

const decide = (id: string, body: Record<string, unknown>, key = api.keyA) =>
  api.call(key, 'POST', `/api/v1/cases/${id}/decision`, {
    outcome: 'declined',
    reason: 'Declined after our own risk review.',
    decidedBy: 'staff_42',
    ...(body['outcome'] === 'approved' ? {} : { declineReason: 'REQUIREMENTS_NOT_MET' }),
    ...body,
  });

describe('reading a case decision and hearing about status changes', () => {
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
    expect(await withdraw.json()).toEqual({ status: 'withdrawn', state: 'withdrawn' });

    // Withdrawing again, or a case that does not exist, is answered plainly.
    const again = await api.call(api.keyA, 'POST', `/api/v1/cases/${created.id}/withdraw`, {
      reason: 'The applicant asked to start again.',
    });
    expect(again.status).toBe(409);
    expect(((await again.json()) as { error: string }).error).toBe('final_state');
    const missing = await api.call(api.keyA, 'POST', '/api/v1/cases/case_missing/withdraw', {
      reason: 'The applicant asked to start again.',
    });
    expect(missing.status).toBe(404);

    const queued = await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx
        .select({ payload: jobs.payload, maxAttempts: jobs.maxAttempts })
        .from(jobs)
        .where(and(eq(jobs.caseId, created.id), eq(jobs.type, 'webhook.deliver'))),
    );
    expect(queued).toHaveLength(1);
    // A receiver that is down for hours still gets the event.
    expect(queued[0]?.maxAttempts).toBe(30);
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

  describe('recording a decision made in the business’s own system', () => {
    it('is refused while the policy does not allow it', async () => {
      const id = await queuedCase();
      const res = await decide(id, {});
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe('api_decisions_off');
    });

    it('declines a queued case, records who decided, and answers repeats plainly', async () => {
      await allowDecisions({ enabled: true, allowApprove: false });
      const id = await queuedCase();

      const res = await decide(id, {});
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        status: 'declined',
        state: 'declined',
        pendingSecondApproval: false,
      });

      expect(await errorOf(await decide(id, {}))).toEqual({ status: 409, error: 'same_status' });
      expect(await errorOf(await decide(id, { outcome: 'approved' }))).toEqual({
        status: 409,
        error: 'already_decided',
      });

      const [audit] = await withTenant(api.runtime.db, api.tenantA, (tx) =>
        tx
          .select({ actorKind: auditEvents.actorKind, metadata: auditEvents.metadata })
          .from(auditEvents)
          .where(and(eq(auditEvents.caseId, id), eq(auditEvents.action, 'case.api_decided'))),
      );
      expect(audit).toMatchObject({ actorKind: 'api', metadata: { decidedBy: 'staff_42' } });
      expect((await decisionOf(api.keyA, id)).body.status).toBe('declined');
    });

    it('declines only with a reason the business can pass on, and says it in the read and the webhook', async () => {
      await allowDecisions({ enabled: true, allowApprove: true });
      const id = await queuedCase();
      expect((await decisionOf(api.keyA, id)).body.declineReason).toBeNull();

      expect(await errorOf(await decide(id, { declineReason: undefined }))).toEqual({
        status: 400,
        error: 'validation_error',
      });
      expect(await errorOf(await decide(id, { declineReason: 'NOT_A_REASON' }))).toEqual({
        status: 400,
        error: 'validation_error',
      });
      expect((await decide(id, { declineReason: 'DOCUMENT_EXPIRED' })).status).toBe(200);
      expect((await decisionOf(api.keyA, id)).body.declineReason).toBe('DOCUMENT_EXPIRED');

      const deliveries = await withTenant(api.runtime.db, api.tenantA, (tx) =>
        tx
          .select({ payload: jobs.payload })
          .from(jobs)
          .where(and(eq(jobs.caseId, id), eq(jobs.type, 'webhook.deliver'))),
      );
      expect(deliveries.map((d) => d.payload['body'])).toContainEqual(
        expect.objectContaining({ status: 'declined', declineReason: 'DOCUMENT_EXPIRED' }),
      );
    });

    it('approves only when the policy allows approving too', async () => {
      await allowDecisions({ enabled: true, allowApprove: false });
      const id = await queuedCase();
      const res = await decide(id, { outcome: 'approved' });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toBe('api_approvals_off');
    });

    it('approves only once screening ran for every name', async () => {
      await allowDecisions({ enabled: true, allowApprove: true });
      const id = await queuedCase();
      const unscreened = await decide(id, { outcome: 'approved' });
      expect(unscreened.status).toBe(409);
      expect(((await unscreened.json()) as { error: string }).error).toBe('screening_not_finished');

      await withTenant(api.runtime.db, api.tenantA, (tx) =>
        tx.insert(checks).values({
          id: `chk_${randomUUID().slice(0, 8)}`,
          tenantId: api.tenantA,
          caseId: id,
          kind: 'sanctions_pep',
          label: 'Sanctions & PEP',
          status: 'passed',
          detail: 'Clear across 1 screened name(s)',
        }),
      );
      const res = await decide(id, { outcome: 'approved' });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { status: string }).status).toBe('approved');
    });

    it('takes a note from the business’s system for the case record', async () => {
      const id = await queuedCase();
      const added = await api.call(api.keyA, 'POST', `/api/v1/cases/${id}/notes`, {
        body: 'Account restricted by staff_42 after our own review.',
      });
      expect(added.status).toBe(201);
      const detail = (await (await api.call(api.keyA, 'GET', `/api/v1/cases/${id}`)).json()) as {
        notes: Array<{ body: string; authorName: string | null }>;
      };
      expect(detail.notes).toEqual([
        expect.objectContaining({
          body: 'Account restricted by staff_42 after our own review.',
          authorName: null,
        }),
      ]);
      expect(
        (await api.call(api.keyB, 'POST', `/api/v1/cases/${id}/notes`, { body: 'Elsewhere' })).status,
      ).toBe(404);
    });

    it('keeps a note as long as a letter to the customer, line breaks and all, and refuses a longer one', async () => {
      const id = await queuedCase();
      const line = 'We could not confirm the registered address of Kestrelmoor Trading Ltd.\n';
      const letter = `${line.repeat(Math.ceil(NOTE_MAX_LENGTH / line.length)).slice(0, NOTE_MAX_LENGTH - 1)}.`;
      expect(letter).toHaveLength(NOTE_MAX_LENGTH);

      const added = await api.call(api.keyA, 'POST', `/api/v1/cases/${id}/notes`, { body: letter });
      expect(added.status).toBe(201);
      expect(((await added.json()) as { body: string }).body).toBe(letter);

      const tooLong = await api.call(api.keyA, 'POST', `/api/v1/cases/${id}/notes`, { body: `${letter}x` });
      expect(tooLong.status).toBe(400);
      expect(await tooLong.json()).toMatchObject({
        error: 'validation_error',
        message: 'A note is 1 to 10,000 characters.',
      });
    });

    it('needs the person who decided', async () => {
      await allowDecisions({ enabled: true, allowApprove: true });
      const id = await queuedCase();
      expect((await decide(id, { decidedBy: '' })).status).toBe(400);
    });

    it('never decides another workspace’s case', async () => {
      await allowDecisions({ enabled: true, allowApprove: true });
      const id = await queuedCase();
      expect((await decide(id, {}, api.keyB)).status).toBe(404);
      expect((await decisionOf(api.keyA, id)).body.status).toBe('in_review');
    });
  });
});
