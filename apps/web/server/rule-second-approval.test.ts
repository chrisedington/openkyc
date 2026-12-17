import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { applyCaseTransition, auditEvents, cases, policies, withTenant } from '@openkyc/db';
import type { WorkflowDefinition } from '@openkyc/core';
import { agreeToNotice } from './applicant-test-helpers.ts';
import { TEST_MEMBER_PASSWORD, createTestServer, withAuth, type TestServer } from './test-harness.ts';

// A questionnaire or flow rule can ask for a second reviewer whatever the policy says. The
// investigation stores why on the case; every way of deciding it then has to honour that.

const PEP = 'Applicant self-declared PEP status; requires senior second approval.';

let t: TestServer;
let tenant: string;
let key: string;
let reviewer: string;

const queuedCase = async (secondApprovalReasons: string[]) => {
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: key },
      { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Applicant' } } },
    ),
  );
  const { id } = (await res.json()) as { id: string };
  await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
    await applyCaseTransition(
      tx,
      tenant,
      id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    // As the investigation does: store what it found on the case, then move the case on.
    await tx
      .update(cases)
      .set({ secondApprovalReasons })
      .where(and(eq(cases.id, id), eq(cases.tenantId, tenant)));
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
    );
  });
  return id;
};

const storedReasons = (id: string) =>
  withTenant(t.testDb.runtime.db, tenant, async (tx) => {
    const [row] = await tx
      .select({ reasons: cases.secondApprovalReasons })
      .from(cases)
      .where(and(eq(cases.id, id), eq(cases.tenantId, tenant)));
    return row?.reasons;
  });

const applicantAnswers = (isPep: boolean) => ({
  employment_status: 'employed',
  source_of_funds: ['salary'],
  expected_monthly_volume_usd: 2000,
  is_pep: isPep,
  ...(isPep ? { pep_role: 'Member of an invented city council' } : {}),
  us_tax_person: false,
  attestation: true,
});

const stateAfter = async (res: Response) => ((await res.json()) as { state: string }).state;

const approveInConsole = (id: string) =>
  t.request(
    `/api/v1/cases/${id}/decide`,
    withAuth(
      { cookie: reviewer },
      { method: 'POST', body: { outcome: 'approved', reason: 'Every document checks out.' } },
    ),
  );

const declineThroughApi = (id: string) =>
  t.request(
    `/api/v1/cases/${id}/decision`,
    withAuth(
      { apiKey: key },
      {
        method: 'POST',
        body: {
          outcome: 'declined',
          reason: 'Declined after our own review.',
          declineReason: 'REQUIREMENTS_NOT_MET',
          decidedBy: 'staff_42',
        },
      },
    ),
  );

beforeAll(async () => {
  t = await createTestServer();
  ({ tenantId: tenant } = await t.createTenant('Rule second approval'));
  // Low-risk declines need one reviewer under the default policy: only the rule can ask for two.
  await withTenant(t.testDb.runtime.db, tenant, async (tx) => {
    for (const row of await tx.select().from(policies).where(eq(policies.tenantId, tenant))) {
      await tx
        .update(policies)
        .set({ config: { ...row.config, apiDecisions: { enabled: true, allowApprove: false } } })
        .where(and(eq(policies.id, row.id), eq(policies.tenantId, tenant)));
    }
  });
  key = await t.createApiKey(tenant, ['*']);
  ({ cookie: reviewer } = await t.signInMember(tenant, 'reviewer'));
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('a rule that asks for a second reviewer', () => {
  it('holds a reviewer’s approval for a second reviewer, and the audit log says why', async () => {
    const ruled = await queuedCase([PEP]);
    expect(await stateAfter(await approveInConsole(ruled))).toBe('awaiting_second_approval');
    const audit = await withTenant(t.testDb.runtime.db, tenant, (tx) =>
      tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(and(eq(auditEvents.tenantId, tenant), eq(auditEvents.caseId, ruled))),
    );
    expect(
      audit.some((e) => JSON.stringify(e.metadata['secondApprovalReasons']) === JSON.stringify([PEP])),
    ).toBe(true);

    expect(await stateAfter(await approveInConsole(await queuedCase([])))).toBe('approved');
  });

  it('holds a decision recorded through the API too', async () => {
    expect(await stateAfter(await declineThroughApi(await queuedCase([PEP])))).toBe(
      'awaiting_second_approval',
    );
    expect(await stateAfter(await declineThroughApi(await queuedCase([])))).toBe('declined');
  });

  it('shows the console why', async () => {
    const id = await queuedCase([PEP]);
    const res = await t.request(`/api/v1/cases/${id}`, withAuth({ cookie: reviewer }));
    expect(
      ((await res.json()) as { case: { secondApprovalReasons: string[] } }).case.secondApprovalReasons,
    ).toEqual([PEP]);
  });

  it('comes from the applicant’s answers through a real investigation, and goes when they change', async () => {
    // The workspace's own flow for people, with nothing to photograph.
    const listed = await t.request('/api/v1/workflows', withAuth({ apiKey: key }));
    const { workflows } = (await listed.json()) as { workflows: Array<{ definition: WorkflowDefinition }> };
    const starter = workflows.find((w) => w.definition.subjectType === 'person')?.definition;
    if (!starter) throw new Error('The workspace has no flow for people.');
    const flow = {
      ...starter,
      slug: 'questions-only',
      steps: starter.steps.map((step) =>
        step.kind === 'id_document' || step.kind === 'liveness_selfie'
          ? { ...step, enabled: false, required: false }
          : step,
      ),
    };
    const { cookie } = await t.signInMember(tenant, 'admin');
    const confirmed = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'password', password: TEST_MEMBER_PASSWORD } }),
    );
    expect(confirmed.status).toBe(200);
    const published = await t.request(
      '/api/v1/workflows',
      withAuth({ cookie }, { method: 'POST', body: flow }),
    );
    expect(published.status).toBe(201);
    const workflowId = ((await published.json()) as { workflow: { id: string } }).workflow.id;
    const created = (await (
      await t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: key },
          {
            method: 'POST',
            body: { subjectType: 'person', workflowId, person: { fullName: 'Invented Applicant' } },
          },
        ),
      )
    ).json()) as { id: string; applicantToken: string };
    const token = created.applicantToken;
    expect((await agreeToNotice(t.request, token)).status).toBe(200);
    const answerAndSubmit = async (isPep: boolean) => {
      const answered = await t.request(`/api/applicant/${token}/questionnaire`, {
        method: 'POST',
        body: JSON.stringify({ answers: applicantAnswers(isPep) }),
        headers: { 'Content-Type': 'application/json' },
      });
      expect(answered.status).toBe(200);
      const submitted = await t.request(`/api/applicant/${token}/submit`, {
        method: 'POST',
        body: JSON.stringify({ timezone: 'Europe/London', language: 'en-GB' }),
        headers: { 'Content-Type': 'application/json' },
      });
      expect(submitted.status).toBe(200);
      return storedReasons(created.id);
    };

    expect(await answerAndSubmit(true)).toEqual([PEP]);
    const investigated = await withTenant(t.testDb.runtime.db, tenant, (tx) =>
      tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.tenantId, tenant),
            eq(auditEvents.caseId, created.id),
            eq(auditEvents.action, 'case.investigation_completed'),
          ),
        ),
    );
    expect(investigated.at(-1)?.metadata['reviewReasons']).toEqual(
      expect.arrayContaining(['Questionnaire triggered senior second approval.']),
    );

    // The reviewer asks again; this time the applicant holds no public role, and the rule stops applying.
    const asked = await t.request(
      `/api/v1/cases/${created.id}/request-info`,
      withAuth(
        { cookie: reviewer },
        {
          method: 'POST',
          body: { reason: 'Please check your answers again.', requestedSteps: ['questionnaire'] },
        },
      ),
    );
    expect(asked.status).toBe(200);
    expect(await answerAndSubmit(false)).toEqual([]);
  });
});
