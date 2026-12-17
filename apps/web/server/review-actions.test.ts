import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { LIVENESS_LIMITS } from '@openkyc/core';
import {
  applyCaseTransition,
  cases,
  checks,
  evidence,
  livenessSessions,
  screeningMatches,
  withTenant,
} from '@openkyc/db';
import { fixturePhoto } from './api-test-fixture.ts';
import { MAX_UPLOADS_PER_SLOT } from './applicant-case.ts';
import { agreeToNotice } from './applicant-test-helpers.ts';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The console's review actions answer like the API: a status and state, or a code to show.

let t: TestServer;
let tenant: string;
let key: string;
let reviewer: string;
let reviewerUserId: string;
let senior: string;

const post = (cookie: string, path: string, body: unknown = {}) =>
  t.request(path, withAuth({ cookie }, { method: 'POST', body }));

const get = async (cookie: string, path: string) =>
  (await t.request(path, withAuth({ cookie }, { method: 'GET' }))).json() as Promise<
    Record<string, number> & { cases: Array<{ id: string }> }
  >;

const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as unknown });

const openCaseWithToken = async () => {
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: key },
      { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Reviewee' } } },
    ),
  );
  return (await res.json()) as { id: string; applicantToken: string };
};

const openCase = async () => (await openCaseWithToken()).id;

const upload = (token: string, slot: string) => {
  const form = new FormData();
  form.set('slot', slot);
  form.set(
    'file',
    new File([new Uint8Array(fixturePhoto('specimen-passport-photo'))], 'upload.jpg', { type: 'image/jpeg' }),
  );
  return t.request(`/api/applicant/${token}/documents`, { method: 'POST', body: form });
};

const queuedCase = async (riskLevel: 'low' | 'high' = 'low') => {
  const id = await openCase();
  await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
    // The investigation stores the risk it found with its results, before moving the case on.
    await tx
      .update(cases)
      .set({ riskLevel })
      .where(and(eq(cases.id, id), eq(cases.tenantId, tenant)));
    await applyCaseTransition(
      tx,
      tenant,
      id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    await applyCaseTransition(
      tx,
      tenant,
      id,
      {
        type: 'investigation_completed',
        allChecksPassed: false,
        riskLevel,
        possibleMatchCount: 0,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
    );
  });
  return id;
};

const addPendingMatch = async (caseId: string) => {
  await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
    const evidenceId = `evidence_${caseId}`;
    await tx.insert(evidence).values({
      id: evidenceId,
      tenantId: tenant,
      caseId,
      citationNumber: 1,
      kind: 'sanctions_entry',
      title: 'Invented list entry',
      source: 'fixture',
    });
    await tx.insert(screeningMatches).values({
      id: `match_${caseId}`,
      tenantId: tenant,
      caseId,
      subjectName: 'Invented Reviewee',
      listName: 'Fixture list',
      listCategory: 'sanctions',
      matchedName: 'Invented Reviewee',
      matchScore: 0.91,
      riskScore: 0.8,
      evidenceId,
    });
    await tx.insert(checks).values({
      id: `check_${caseId}`,
      tenantId: tenant,
      caseId,
      kind: 'sanctions_pep',
      label: 'Sanctions',
      status: 'review',
      detail: 'One possible match',
    });
  });
};

beforeAll(async () => {
  t = await createTestServer();
  ({ tenantId: tenant } = await t.createTenant('Review Actions'));
  key = await t.createApiKey(tenant, ['*']);
  ({ cookie: reviewer, userId: reviewerUserId } = await t.signInMember(tenant, 'reviewer'));
  ({ cookie: senior } = await t.signInMember(tenant, 'senior_reviewer'));
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('review actions', () => {
  it('waits for fresh requested evidence, including an optional step, before resubmission', async () => {
    const { id, applicantToken } = await openCaseWithToken();
    expect((await agreeToNotice(t.request, applicantToken)).status).toBe(200);
    expect((await upload(applicantToken, 'id_front')).status).toBe(201);
    const liveness = () =>
      t.request(`/api/applicant/${applicantToken}/liveness`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ camera: 'unavailable' }),
      });
    for (let attempt = 1; attempt < LIVENESS_LIMITS.maxAttempts; attempt++) {
      expect((await liveness()).status).toBe(201);
    }
    const previous = (await (await liveness()).json()) as { id: string };
    const oldFrame = `frame_${id}`;
    await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
      await tx.insert(evidence).values({
        id: oldFrame,
        tenantId: tenant,
        caseId: id,
        citationNumber: 2,
        kind: 'selfie',
        title: 'Previous selfie',
        source: 'fixture',
        metadata: { livenessSessionId: previous.id, pose: 'center' },
      });
      await tx
        .update(livenessSessions)
        .set({
          state: 'passed',
          keptFrames: [{ pose: 'center', evidenceId: oldFrame, sha256: 'test' }],
        })
        .where(and(eq(livenessSessions.tenantId, tenant), eq(livenessSessions.id, previous.id)));
      expect(
        await applyCaseTransition(
          tx,
          tenant,
          id,
          { type: 'applicant_submitted', requiredInputsPresent: true },
          { kind: 'applicant' },
        ),
      ).toMatchObject({ ok: true });
      expect(
        await applyCaseTransition(
          tx,
          tenant,
          id,
          {
            type: 'investigation_completed',
            allChecksPassed: false,
            riskLevel: 'low',
            possibleMatchCount: 0,
            confirmedSanctionsCount: 0,
            reviewReasons: [],
          },
          { kind: 'worker' },
        ),
      ).toMatchObject({ ok: true, state: 'ready_for_review' });
    });

    expect(
      await answer(
        await post(reviewer, `/api/v1/cases/${id}/request-info`, {
          reason: 'Please send a company document.',
          requestedSteps: ['corporate_documents'],
        }),
      ),
    ).toMatchObject({ status: 400, body: { error: 'validation_error' } });

    expect(
      await answer(
        await post(reviewer, `/api/v1/cases/${id}/request-info`, {
          reason: 'Please send fresh identity and address documents.',
          requestedSteps: ['id_document', 'liveness_selfie', 'proof_of_address'],
        }),
      ),
    ).toMatchObject({ status: 200, body: { state: 'awaiting_applicant' } });

    const flow = (await (await t.request(`/api/applicant/${applicantToken}`)).json()) as {
      progress: {
        uploads: { id_front: number; proof_of_address: number };
        liveness: { attemptsLeft: number };
      };
      missingSteps: string[];
    };
    expect(flow.progress.uploads.id_front).toBe(0);
    expect(flow.progress.liveness.attemptsLeft).toBe(LIVENESS_LIMITS.maxAttempts);
    expect(flow.missingSteps).toEqual(['id_document', 'liveness_selfie', 'proof_of_address']);
    const submit = () => t.request(`/api/applicant/${applicantToken}/submit`, { method: 'POST', body: '{}' });
    expect((await submit()).status).toBe(400);

    expect((await upload(applicantToken, 'id_front')).status).toBe(201);
    const afterId = (await (await t.request(`/api/applicant/${applicantToken}`)).json()) as {
      missingSteps: string[];
    };
    expect(afterId.missingSteps).toEqual(['liveness_selfie', 'proof_of_address']);
    expect((await submit()).status).toBe(400);

    expect((await upload(applicantToken, 'proof_of_address')).status).toBe(201);
    expect((await liveness()).status).toBe(201);
    expect((await submit()).status).toBe(200);
    const [face] = await t.testDb.runtime.db
      .select()
      .from(checks)
      .where(and(eq(checks.tenantId, tenant), eq(checks.caseId, id), eq(checks.kind, 'liveness_face')));
    expect(face?.reasonCodes).toContain('LIVENESS_NOT_RUN');
    expect(face?.evidenceIds).not.toContain(oldFrame);
  });

  it('refuses a retake request when the document has reached its upload limit', async () => {
    const id = await queuedCase();
    await withTenant(t.testDb.runtime.db, tenant, (tx) =>
      tx.insert(evidence).values(
        Array.from({ length: MAX_UPLOADS_PER_SLOT }, (_, n) => ({
          id: `ev_limit_${id}_${n}`,
          tenantId: tenant,
          caseId: id,
          citationNumber: n + 1,
          kind: 'id_document',
          title: 'Invented identity document',
          source: 'fixture',
          metadata: { slot: 'id_front' },
        })),
      ),
    );

    expect(
      await answer(
        await post(reviewer, `/api/v1/cases/${id}/request-info`, {
          reason: 'Please send the identity document again.',
          requestedSteps: ['id_document'],
        }),
      ),
    ).toMatchObject({ status: 409, body: { error: 'requested_step_unavailable' } });
  });

  it('claims and releases a queued case', async () => {
    const id = await queuedCase();
    expect(await answer(await post(reviewer, `/api/v1/cases/${id}/claim`))).toEqual({
      status: 200,
      body: { status: 'in_review', state: 'in_review' },
    });
    expect(await answer(await post(reviewer, `/api/v1/cases/${id}/release`))).toEqual({
      status: 200,
      body: { status: 'in_review', state: 'ready_for_review' },
    });
  });

  it('refuses with a code a person can be shown', async () => {
    const waiting = await openCase();
    const early = await answer(
      await post(reviewer, `/api/v1/cases/${waiting}/decide`, { outcome: 'approved', reason: 'Looks fine.' }),
    );
    expect(early).toMatchObject({ status: 409, body: { error: 'not_ready_for_decision' } });
    expect((early.body as { message: string }).message.length).toBeGreaterThan(0);

    expect(await answer(await post(reviewer, '/api/v1/cases/case_missing/claim'))).toMatchObject({
      status: 404,
      body: { error: 'not_found' },
    });
    expect(
      await answer(await post(reviewer, '/api/v1/cases/case_missing/request-info', { reason: 'Need more.' })),
    ).toMatchObject({ status: 404, body: { error: 'not_found' } });
  });

  it('decides, and asks the second person for their reason when they send it back', async () => {
    // The default policy wants a second approval for high-risk cases.
    const id = await queuedCase('high');
    expect(
      await answer(
        await post(reviewer, `/api/v1/cases/${id}/decide`, {
          outcome: 'approved',
          reason: 'Source of funds explained by the payslips.',
        }),
      ),
    ).toEqual({
      status: 200,
      body: { status: 'in_review', state: 'awaiting_second_approval', pendingSecondApproval: true },
    });

    expect((await post(senior, `/api/v1/cases/${id}/second-approval`, { action: 'disagreed' })).status).toBe(
      400,
    );
    expect(
      await answer(
        await post(senior, `/api/v1/cases/${id}/second-approval`, {
          action: 'disagreed',
          reason: 'The payslips do not cover the large deposit in March.',
        }),
      ),
    ).toEqual({ status: 200, body: { status: 'in_review', state: 'in_review' } });
  });

  it('refuses console approval while a screening match still needs review', async () => {
    const id = await queuedCase();
    await addPendingMatch(id);
    const result = await answer(
      await post(reviewer, `/api/v1/cases/${id}/decide`, {
        outcome: 'approved',
        reason: 'The case looks complete.',
      }),
    );
    expect(result).toMatchObject({ status: 409, body: { error: 'screening_unresolved' } });
    const [row] = await t.testDb.runtime.db
      .select({ state: cases.state })
      .from(cases)
      .where(eq(cases.id, id));
    expect(row?.state).toBe('ready_for_review');
    expect(
      await answer(
        await post(reviewer, `/api/v1/cases/${id}/decide`, {
          outcome: 'declined',
          reason: 'Unresolved screening warrants a decline.',
          declineReason: 'REQUIREMENTS_NOT_MET',
        }),
      ),
    ).toMatchObject({ status: 200, body: { state: 'declined' } });
  });

  it('refuses confirmation of an earlier approval proposal with an unresolved match', async () => {
    const id = await queuedCase('high');
    await addPendingMatch(id);
    await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
      const actor = { kind: 'reviewer' as const, userId: reviewerUserId, role: 'reviewer' as const };
      expect(await applyCaseTransition(tx, tenant, id, { type: 'claimed' }, actor)).toMatchObject({
        ok: true,
        state: 'in_review',
      });
      expect(
        await applyCaseTransition(
          tx,
          tenant,
          id,
          { type: 'decided', outcome: 'approved', reason: 'Earlier proposal', riskLevel: 'high' },
          actor,
        ),
      ).toMatchObject({ ok: true, state: 'awaiting_second_approval' });
    });

    const result = await answer(
      await post(senior, `/api/v1/cases/${id}/second-approval`, { action: 'confirmed' }),
    );
    expect(result).toMatchObject({ status: 409, body: { error: 'screening_unresolved' } });
    const [row] = await t.testDb.runtime.db
      .select({ state: cases.state })
      .from(cases)
      .where(eq(cases.id, id));
    expect(row?.state).toBe('awaiting_second_approval');
    expect(
      await answer(
        await post(senior, `/api/v1/cases/${id}/second-approval`, {
          action: 'disagreed',
          reason: 'Resolve the screening match before approval.',
        }),
      ),
    ).toMatchObject({ status: 200, body: { state: 'in_review' } });
  });

  it('counts each queue as it lists it, leaving reviewers out of their own proposals', async () => {
    const id = await queuedCase('high');
    await post(reviewer, `/api/v1/cases/${id}/decide`, {
      outcome: 'approved',
      reason: 'Source of funds explained by the payslips.',
    });
    const queues = {
      needs_review: 'needsReview',
      assigned: 'assignedToMe',
      waiting: 'waitingOnApplicant',
      high_risk: 'highRisk',
    } as const;

    for (const cookie of [reviewer, senior]) {
      const counts = await get(cookie, '/api/v1/queues');
      for (const [queue, field] of Object.entries(queues)) {
        const listed = await get(cookie, `/api/v1/cases?queue=${queue}&limit=200`);
        expect(counts[field], `${queue}`).toBe(listed.cases.length);
      }
    }
    const proposerQueue = await get(reviewer, '/api/v1/cases?queue=needs_review&limit=200');
    expect(proposerQueue.cases.map((c) => c.id)).not.toContain(id);
    const secondQueue = await get(senior, '/api/v1/cases?queue=needs_review&limit=200');
    expect(secondQueue.cases.map((c) => c.id)).toContain(id);
    // High risk and still open (it waits on a second approval), so it shows.
    const highRisk = await get(senior, '/api/v1/cases?queue=high_risk&limit=200');
    expect(highRisk.cases.map((c) => c.id)).toContain(id);
  });
});
