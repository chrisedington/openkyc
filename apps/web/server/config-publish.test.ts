import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { PolicyConfig, QuestionnaireTemplate, WorkflowDefinition } from '@openkyc/core';
import { applyCaseTransition, cases, policies, withTenant } from '@openkyc/db';
import { agreeToNotice } from './applicant-test-helpers.ts';
import { TEST_MEMBER_PASSWORD, createTestServer, withAuth, type TestServer } from './test-harness.ts';

// Publishing a flow, a policy or a questionnaire makes a new version of it. Cases opened afterwards
// use the newest version; a case keeps the versions it was opened with.

interface Workspace {
  tenant: string;
  key: string;
  admin: string;
}
interface Row<T> {
  id: string;
  slug: string;
  version: number;
  subjectType: string;
  definition: T;
  config: T;
}

let t: TestServer;
let ws: Workspace;

async function newWorkspace(name: string, confirm = true): Promise<Workspace> {
  const { tenantId } = await t.createTenant(name);
  const key = await t.createApiKey(tenantId, ['*']);
  const { cookie } = await t.signInMember(tenantId, 'admin');
  if (confirm) {
    const response = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'password', password: TEST_MEMBER_PASSWORD } }),
    );
    expect(response.status).toBe(200);
  }
  return { tenant: tenantId, key, admin: cookie };
}

const get = (w: Workspace, path: string) => t.request(path, withAuth({ apiKey: w.key }));
const post = (w: Workspace, path: string, body: unknown) =>
  t.request(path, withAuth({ cookie: w.admin }, { method: 'POST', body }));

async function listed<T>(
  w: Workspace,
  kind: 'workflows' | 'policies' | 'questionnaires',
): Promise<Array<Row<T>>> {
  return ((await (await get(w, `/api/v1/${kind}`)).json()) as Record<string, Array<Row<T>>>)[kind] ?? [];
}

async function forPeople<T>(
  w: Workspace,
  kind: 'workflows' | 'policies' | 'questionnaires',
): Promise<Row<T>> {
  const row = (await listed<T>(w, kind)).find((r) => r.subjectType === 'person');
  if (!row) throw new Error(`No ${kind} for people.`);
  return row;
}

async function publish<T>(w: Workspace, kind: 'workflows' | 'policies' | 'questionnaires', body: unknown) {
  const res = await post(w, `/api/v1/${kind}`, body);
  expect(res.status).toBe(201);
  return Object.values((await res.json()) as Record<string, Row<T>>)[0] as Row<T>;
}

async function openCase(w: Workspace, extra: Record<string, string> = {}) {
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: w.key },
      {
        method: 'POST',
        body: { subjectType: 'person', person: { fullName: 'Invented Applicant' }, ...extra },
      },
    ),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; applicantToken: string };
}

async function opened(w: Workspace, id: string) {
  const [row] = await withTenant(t.testDb.runtime.db, w.tenant, (tx) =>
    tx
      .select({ policy: cases.policySnapshot, workflow: cases.workflowSnapshot })
      .from(cases)
      .where(and(eq(cases.id, id), eq(cases.tenantId, w.tenant))),
  );
  if (!row) throw new Error('No such case.');
  return row;
}

/** What the applicant's link shows: the flow's steps and the questionnaire. */
async function applicantSees(token: string) {
  return (await (await t.request(`/api/applicant/${token}`)).json()) as {
    workflow: { steps: Array<{ kind: string }> };
    questionnaire: QuestionnaireTemplate;
  };
}

/** Moves a case into the queue, as an applicant's submission and a finished investigation would. */
const queue = (w: Workspace, id: string) =>
  withTenant(t.testDb.runtime.db, w.tenant, async (tx) => {
    await applyCaseTransition(
      tx,
      w.tenant,
      id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    await applyCaseTransition(
      tx,
      w.tenant,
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

const declineThroughApi = (w: Workspace, id: string) =>
  t.request(
    `/api/v1/cases/${id}/decision`,
    withAuth(
      { apiKey: w.key },
      {
        method: 'POST',
        body: {
          outcome: 'declined',
          reason: 'Declined after our own review.',
          declineReason: 'REQUIREMENTS_NOT_MET',
          decidedBy: 'staff_7',
        },
      },
    ),
  );

beforeAll(async () => {
  t = await createTestServer();
  ws = await newWorkspace('Publishing');
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('publishing', () => {
  it('requires recent confirmation before publishing any configuration', async () => {
    const fresh = await newWorkspace('Unconfirmed publisher', false);
    for (const kind of ['workflows', 'policies', 'questionnaires'] as const) {
      const current = (await listed<unknown>(fresh, kind))[0];
      const body = current?.definition ?? current?.config;
      const blocked = await post(fresh, `/api/v1/${kind}`, body);
      expect([kind, blocked.status, ((await blocked.json()) as { error: string }).error]).toEqual([
        kind,
        403,
        'step_up_required',
      ]);
      expect((await listed<unknown>(fresh, kind))[0]?.version).toBe(current?.version);
    }

    const confirmed = await post(fresh, '/api/security/confirm', {
      method: 'password',
      password: TEST_MEMBER_PASSWORD,
    });
    expect(confirmed.status).toBe(200);
    for (const kind of ['workflows', 'policies', 'questionnaires'] as const) {
      const current = (await listed<unknown>(fresh, kind))[0];
      const body = current?.definition ?? current?.config;
      expect((await post(fresh, `/api/v1/${kind}`, body)).status).toBe(201);
    }
  });

  it('a policy reaches the cases opened after it, and open cases keep theirs', async () => {
    const before = await openCase(ws);
    const policy = await forPeople<PolicyConfig>(ws, 'policies');
    const published = await publish<PolicyConfig>(ws, 'policies', {
      ...policy.config,
      apiDecisions: { enabled: true, allowApprove: false },
    });
    expect(published.version).toBe(2);
    const after = await openCase(ws);

    expect((await opened(ws, after.id)).policy).toMatchObject({
      version: 2,
      apiDecisions: { enabled: true },
    });
    expect((await opened(ws, before.id)).policy.version).toBe(1);
    await queue(ws, before.id);
    await queue(ws, after.id);
    expect((await declineThroughApi(ws, after.id)).status).toBe(200);
    const refused = await declineThroughApi(ws, before.id);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(((await refused.json()) as { error: string }).error).toBe('api_decisions_off');
  });

  it('approves nothing on its own for a case whose workspace has no policy published for it', async () => {
    const bare = await newWorkspace('No person policy');
    await withTenant(t.testDb.runtime.db, bare.tenant, (tx) =>
      tx.delete(policies).where(and(eq(policies.tenantId, bare.tenant), eq(policies.subjectType, 'person'))),
    );
    const { id } = await openCase(bare);
    expect((await opened(bare, id)).policy.autoApprove).toMatchObject({
      enabled: false,
      trustBuiltInLiveness: false,
      trustAddressProof: false,
    });
  });

  it('a flow reaches the cases opened after it, with the newest questionnaire', async () => {
    const before = await openCase(ws);
    const flow = await forPeople<WorkflowDefinition>(ws, 'workflows');
    // Nothing to photograph: the applicant only answers the questions.
    await publish<WorkflowDefinition>(ws, 'workflows', {
      ...flow.definition,
      steps: flow.definition.steps.map((step) =>
        step.kind === 'id_document' || step.kind === 'liveness_selfie'
          ? { ...step, enabled: false, required: false }
          : step,
      ),
    });
    const questionnaire = await forPeople<QuestionnaireTemplate>(ws, 'questionnaires');
    const reworded = 'Declared a public role; a senior reviewer confirms.';
    const newQuestionnaire = await publish<QuestionnaireTemplate>(ws, 'questionnaires', {
      ...questionnaire.definition,
      rules: questionnaire.definition.rules.map((rule) =>
        rule.effect === 'require_second_approval' ? { ...rule, reason: reworded } : rule,
      ),
    });
    const after = await openCase(ws);

    const kinds = async (token: string) => (await applicantSees(token)).workflow.steps.map((s) => s.kind);
    expect(await kinds(after.applicantToken)).not.toContain('id_document');
    expect(await kinds(before.applicantToken)).toContain('id_document');
    expect((await applicantSees(after.applicantToken)).questionnaire.version).toBe(newQuestionnaire.version);
    expect((await applicantSees(before.applicantToken)).questionnaire.version).toBe(1);

    // The applicant declares a public role; the investigation holds the decision with the new wording.
    expect((await agreeToNotice(t.request, after.applicantToken)).status).toBe(200);
    const send = (path: string, body: unknown) =>
      t.request(`/api/applicant/${after.applicantToken}/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      });
    const answers = {
      employment_status: 'employed',
      source_of_funds: ['salary'],
      expected_monthly_volume_usd: 2000,
      is_pep: true,
      pep_role: 'Member of an invented city council',
      us_tax_person: false,
      attestation: true,
    };
    expect((await send('questionnaire', { answers })).status).toBe(200);
    expect((await send('submit', {})).status).toBe(200);
    const [stored] = await withTenant(t.testDb.runtime.db, ws.tenant, (tx) =>
      tx
        .select({ reasons: cases.secondApprovalReasons })
        .from(cases)
        .where(and(eq(cases.id, after.id), eq(cases.tenantId, ws.tenant))),
    );
    expect(stored?.reasons).toEqual([reworded]);
  });

  it('treats a named flow or policy as any of its versions, and keeps the default flow when another is added', async () => {
    const versions = async (extra: Record<string, string>) => {
      const { id } = await openCase(ws, extra);
      const { workflow, policy } = await opened(ws, id);
      return { flow: `${workflow.slug} v${workflow.version}`, policy: `${policy.slug} v${policy.version}` };
    };
    const flow = await forPeople<WorkflowDefinition>(ws, 'workflows');
    const policy = await forPeople<PolicyConfig>(ws, 'policies');
    const newest = { flow: `${flow.slug} v${flow.version}`, policy: `${policy.slug} v${policy.version}` };
    // The ids an integration stored before anything was published again.
    const [firstFlowId, firstPolicyId] = await withTenant(t.testDb.runtime.db, ws.tenant, async (tx) => {
      const [c] = await tx
        .select({ workflowId: cases.workflowId, policyId: cases.policyId })
        .from(cases)
        .where(eq(cases.tenantId, ws.tenant))
        .orderBy(cases.createdAt)
        .limit(1);
      return [c?.workflowId ?? '', c?.policyId ?? ''];
    });
    expect(await versions({ workflowId: firstFlowId })).toEqual(newest);
    expect(await versions({ policyId: firstPolicyId })).toMatchObject({ policy: newest.policy });

    const other = await publish<WorkflowDefinition>(ws, 'workflows', {
      ...flow.definition,
      slug: 'second-flow',
    });
    expect(await versions({})).toEqual(newest);
    expect((await versions({ workflowId: other.id })).flow).toBe('second-flow v1');
  });

  it('lists the newest version of each, once', async () => {
    for (const kind of ['workflows', 'policies', 'questionnaires'] as const) {
      const rows = await listed<unknown>(ws, kind);
      expect(new Set(rows.map((r) => r.slug)).size).toBe(rows.length);
    }
    const flows = await listed<WorkflowDefinition>(ws, 'workflows');
    expect(flows.find((f) => f.slug === 'kyc-standard')?.version).toBe(2);
  });

  it('numbers versions published at the same time one after the other', async () => {
    const own = await newWorkspace('Publishing at once');
    const policy = await forPeople<PolicyConfig>(own, 'policies');
    const results = await Promise.all(
      Array.from({ length: 5 }, () => post(own, '/api/v1/policies', policy.config)),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    expect((await forPeople<PolicyConfig>(own, 'policies')).version).toBe(6);
  });

  it('refuses a flow that names another workspace’s policy or questionnaire', async () => {
    const other = await newWorkspace('Someone else');
    const theirPolicy = await forPeople<PolicyConfig>(other, 'policies');
    const theirQuestionnaire = await forPeople<QuestionnaireTemplate>(other, 'questionnaires');
    const flow = await forPeople<WorkflowDefinition>(ws, 'workflows');
    const refusal = async (definition: WorkflowDefinition) => {
      const res = await post(ws, '/api/v1/workflows', definition);
      return { status: res.status, error: ((await res.json()) as { error: string }).error };
    };
    expect(await refusal({ ...flow.definition, policyId: theirPolicy.id })).toEqual({
      status: 400,
      error: 'unknown_policy',
    });
    const borrowed = flow.definition.steps.map((step) =>
      step.questionnaireId ? { ...step, questionnaireId: theirQuestionnaire.id } : step,
    );
    expect(await refusal({ ...flow.definition, steps: borrowed })).toEqual({
      status: 400,
      error: 'unknown_questionnaire',
    });
    expect((await forPeople<WorkflowDefinition>(ws, 'workflows')).version).toBe(flow.version);

    // Nor can a case be opened on another workspace's flow or policy.
    const theirFlow = await forPeople<WorkflowDefinition>(other, 'workflows');
    const open = (extra: Record<string, string>) =>
      t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: ws.key },
          {
            method: 'POST',
            body: { subjectType: 'person', person: { fullName: 'Invented Applicant' }, ...extra },
          },
        ),
      );
    expect((await open({ workflowId: theirFlow.id })).status).toBe(404);
    expect((await open({ policyId: theirPolicy.id })).status).toBe(404);
  });

  it('refuses a published flow or policy for the other subject type', async () => {
    const personFlow = await forPeople<WorkflowDefinition>(ws, 'workflows');
    const personPolicy = await forPeople<PolicyConfig>(ws, 'policies');
    const businessFlow = (await listed<WorkflowDefinition>(ws, 'workflows')).find(
      (row) => row.subjectType === 'business',
    );
    const businessPolicy = (await listed<PolicyConfig>(ws, 'policies')).find(
      (row) => row.subjectType === 'business',
    );
    if (!businessFlow || !businessPolicy) throw new Error('No business versions.');
    const open = (subjectType: 'person' | 'business', extra: Record<string, string>) =>
      t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: ws.key },
          {
            method: 'POST',
            body: {
              subjectType,
              ...(subjectType === 'person'
                ? { person: { fullName: 'Invented Applicant' } }
                : { business: { legalName: 'Specimen Company', jurisdiction: 'GBR' } }),
              ...extra,
            },
          },
        ),
      );
    expect((await open('business', { policyId: personPolicy.id })).status).toBe(404);
    expect((await open('business', { workflowId: personFlow.id })).status).toBe(404);
    expect((await open('person', { policyId: businessPolicy.id })).status).toBe(404);
    expect((await open('person', { workflowId: businessFlow.id })).status).toBe(404);
    expect(
      (await open('business', { policyId: businessPolicy.id, workflowId: businessFlow.id })).status,
    ).toBe(201);

    const mismatchedFlow = await publish<WorkflowDefinition>(ws, 'workflows', {
      ...personFlow.definition,
      slug: 'person-flow-with-business-policy',
      policyId: businessPolicy.id,
    });
    expect((await open('person', { workflowId: mismatchedFlow.id })).status).toBe(404);
  });

  it('takes a signed-in admin: neither a key nor a reviewer can publish', async () => {
    const { cookie: reviewer } = await t.signInMember(ws.tenant, 'reviewer');
    for (const kind of ['workflows', 'policies', 'questionnaires'] as const) {
      const current = (await listed<unknown>(ws, kind))[0];
      const body = current?.definition ?? current?.config;
      const asKey = await t.request(
        `/api/v1/${kind}`,
        withAuth({ apiKey: ws.key }, { method: 'POST', body }),
      );
      const asReviewer = await t.request(
        `/api/v1/${kind}`,
        withAuth({ cookie: reviewer }, { method: 'POST', body }),
      );
      expect([kind, asKey.status, asReviewer.status]).toEqual([kind, 403, 403]);
      expect((await listed<unknown>(ws, kind))[0]?.version).toBe(current?.version);
    }
  });

  it('keeps each slug to one subject type', async () => {
    for (const kind of ['workflows', 'policies', 'questionnaires'] as const) {
      const current = await forPeople<Record<string, unknown>>(ws, kind);
      const body = { ...(current.definition ?? current.config), subjectType: 'business' };
      const res = await post(ws, `/api/v1/${kind}`, body);
      expect([kind, res.status, ((await res.json()) as { error: string }).error]).toEqual([
        kind,
        400,
        'subject_type_changed',
      ]);
      expect((await forPeople<unknown>(ws, kind)).version).toBe(current.version);
    }
    // A malformed publish says which field is wrong, so the console can show it.
    const malformed = await post(ws, '/api/v1/policies', { slug: 'kyc-standard' });
    expect(malformed.status).toBe(400);
    expect(((await malformed.json()) as { message: string }).message).toMatch(/^\w+: /);
  });

  it('refuses a timeout too long to schedule, and keeps the version that was live', async () => {
    const current = await forPeople<PolicyConfig>(ws, 'policies');
    const res = await post(ws, '/api/v1/policies', {
      ...current.config,
      timeouts: { ...current.config.timeouts, applicantHours: 1e12 },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toBe(
      'timeouts.applicantHours: At most 2160 hours (90 days).',
    );
    expect((await forPeople<PolicyConfig>(ws, 'policies')).version).toBe(current.version);
  });
});
