import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { applyCaseTransition, auditEvents, cases, policies, withTenant } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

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
        body: { outcome: 'declined', reason: 'Declined after our own review.', decidedBy: 'staff_42' },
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
});
