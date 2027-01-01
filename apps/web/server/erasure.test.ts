import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CreateCaseRequest, SubjectListItem } from '@openkyc/core';
import {
  agentTraces,
  applyCaseTransition,
  auditEvents,
  cases,
  evidence,
  recommendations,
  withTenant,
} from '@openkyc/db';
import { investigateCase } from '@openkyc/pipeline';
import { fixturePhoto } from './api-test-fixture.ts';
import { agreeToNotice } from './applicant-test-helpers.ts';
import { createTestServer, TEST_MEMBER_PASSWORD, withAuth, type TestServer } from './test-harness.ts';

const PERSON = { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' };
const DOCUMENT_NUMBER = 'L898902C3';
// The offline fixture registry's company, its officers and its address.
const BUSINESS = { legalName: 'Kestrelmoor Trading Ltd', registrationNumber: '99481736', jurisdiction: 'GB' };
const BUSINESS_TRACES = ['kestrelmoor', '99481736', 'okafor', 'reyes', 'priya nair', 'coppergate'];
const PERSON_TRACES = ['eriksson', DOCUMENT_NUMBER.toLowerCase(), '1974-08-12', '740812'];

let t: TestServer;

interface Workspace {
  tenant: string;
  key: string;
  admin: string;
}

async function newWorkspace(name: string): Promise<Workspace> {
  const { tenantId } = await t.createTenant(name);
  const key = await t.createApiKey(tenantId, ['*']);
  const { cookie } = await t.signInMember(tenantId, 'admin');
  return { tenant: tenantId, key, admin: cookie };
}

const api = (ws: Workspace, path: string, body?: unknown) =>
  t.request(path, withAuth({ apiKey: ws.key }, body === undefined ? {} : { method: 'POST', body }));
const asAdmin = (ws: Workspace, path: string, body: unknown) =>
  t.request(path, withAuth({ cookie: ws.admin }, { method: 'POST', body }));
const confirmIdentity = (ws: Workspace) =>
  asAdmin(ws, '/api/security/confirm', { method: 'password', password: TEST_MEMBER_PASSWORD });

async function openCase(ws: Workspace, request: CreateCaseRequest) {
  const res = await api(ws, '/api/v1/cases', request);
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; subjectId: string; applicantToken: string };
}

/**
 * A case investigated by the server and declined by a person. A person's case has a passport photo the
 * server read; a business's case is looked up in the fixture registry, with its officers and owners.
 */
async function decidedCase(
  ws: Workspace,
  request: CreateCaseRequest = { subjectType: 'person', person: PERSON },
) {
  const created = await openCase(ws, request);
  expect((await agreeToNotice(t.request, created.applicantToken)).status).toBe(200);
  if (request.subjectType === 'person') {
    const form = new FormData();
    form.set('slot', 'id_front');
    const photo = new Uint8Array(fixturePhoto('specimen-passport-photo'));
    form.set('file', new File([photo], 'p.jpg', { type: 'image/jpeg' }));
    const upload = await t.request(`/api/applicant/${created.applicantToken}/documents`, {
      method: 'POST',
      body: form,
    });
    expect(upload.status).toBe(201);
  }

  const { runtime, config } = t.server;
  await withTenant(runtime.db, ws.tenant, (tx) =>
    applyCaseTransition(
      tx,
      ws.tenant,
      created.id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    ),
  );
  await investigateCase(
    { runtime, pipeline: config.pipeline, storage: config.storage },
    ws.tenant,
    created.id,
  );
  const decided = await asAdmin(ws, `/api/v1/cases/${created.id}/decide`, {
    outcome: 'declined',
    reason: 'Declined by the reviewer.',
    declineReason: 'DETAILS_MISMATCH',
  });
  expect(decided.status).toBe(200);
  return created;
}

const erase = (ws: Workspace, subjectId: string, reason = 'The customer asked us to delete their data.') =>
  asAdmin(ws, `/api/v1/subjects/${subjectId}/erase`, { reason });

async function listed(ws: Workspace, subjectId: string) {
  const res = (await (await api(ws, '/api/v1/subjects?kind=person')).json()) as {
    subjects: SubjectListItem[];
  };
  return res.subjects.find((s) => s.id === subjectId);
}

/**
 * Every row the workspace holds, in every table that has a tenant, as lower-case text. The workspace's
 * own sanctions lists are left out: they are the lists, not anything about the people screened.
 */
async function workspaceRows(tenantId: string): Promise<Array<{ table: string; row: string }>> {
  const { pool } = t.testDb.runtime;
  const tables = await pool.query<{ table_name: string }>(
    `select table_name from information_schema.columns
     where table_schema = 'public' and column_name = 'tenant_id' and table_name <> 'sanctions_entries'
     order by table_name`,
  );
  const rows: Array<{ table: string; row: string }> = [];
  for (const { table_name: table } of tables.rows) {
    const found = await pool.query<{ row: string }>(
      `select lower(to_jsonb(t)::text) as row from "${table}" t where tenant_id = $1`,
      [tenantId],
    );
    rows.push(...found.rows.map(({ row }) => ({ table, row })));
  }
  return rows;
}

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('erasing a person', () => {
  it('needs a recent identity check, a reason, and no open case', async () => {
    const ws = await newWorkspace('Erasure Rules');
    const open = await openCase(ws, { subjectType: 'person', person: PERSON });
    const blocked = await erase(ws, open.subjectId);
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: 'step_up_required' });

    expect((await confirmIdentity(ws)).status).toBe(200);
    expect((await asAdmin(ws, `/api/v1/subjects/${open.subjectId}/erase`, {})).status).toBe(400);
    expect(await listed(ws, open.subjectId)).toMatchObject({
      caseCount: 1,
      openCaseCount: 1,
      erasedAt: null,
    });
    const stillOpen = await erase(ws, open.subjectId);
    expect(stillOpen.status).toBe(409);
    expect(await stillOpen.json()).toMatchObject({ error: 'case_open' });
    expect((await erase(ws, 'sub_missing')).status).toBe(404);

    // An imported copy has no local decision or link to close before erasure.
    await withTenant(t.testDb.runtime.db, ws.tenant, (tx) =>
      tx
        .update(cases)
        .set({ externalSource: 'Previous service', applicantTokenHash: null })
        .where(and(eq(cases.tenantId, ws.tenant), eq(cases.id, open.id))),
    );
    expect(await listed(ws, open.subjectId)).toMatchObject({ caseCount: 1, openCaseCount: 0 });
    expect((await erase(ws, open.subjectId)).status).toBe(200);
  });

  it('removes the files and everything read from them, and keeps what was decided', async () => {
    const ws = await newWorkspace('Erasure Effects');
    const created = await decidedCase(ws);
    const [file] = await withTenant(t.testDb.runtime.db, ws.tenant, (tx) =>
      tx
        .select({ storageKey: evidence.storageKey })
        .from(evidence)
        .where(and(eq(evidence.caseId, created.id), eq(evidence.tenantId, ws.tenant))),
    );
    if (!file?.storageKey) throw new Error('The upload stored no file.');
    // Before: the reviewer can read the passport number.
    const before = (await (await api(ws, `/api/v1/cases/${created.id}`)).json()) as {
      checks: Array<{ data: unknown }>;
    };
    expect(JSON.stringify(before.checks)).toContain(DOCUMENT_NUMBER);
    const ruleReasons = async () =>
      withTenant(t.testDb.runtime.db, ws.tenant, async (tx) => {
        const [row] = await tx
          .select({ reasons: cases.secondApprovalReasons })
          .from(cases)
          .where(and(eq(cases.id, created.id), eq(cases.tenantId, ws.tenant)));
        return row?.reasons;
      });
    // As an investigation stores it when the person declares a public role.
    await withTenant(t.testDb.runtime.db, ws.tenant, (tx) =>
      tx
        .update(cases)
        .set({ secondApprovalReasons: ['Applicant self-declared PEP status.'] })
        .where(and(eq(cases.id, created.id), eq(cases.tenantId, ws.tenant))),
    );
    expect(await ruleReasons()).toHaveLength(1);

    await confirmIdentity(ws);
    const erased = await erase(ws, created.subjectId);
    expect(erased.status).toBe(200);
    expect(await erased.json()).toMatchObject({ erased: true, caseCount: 1, fileCount: 1 });

    await expect(t.server.config.storage.getObject(file.storageKey)).rejects.toThrow();
    const entry = await listed(ws, created.subjectId);
    expect(entry).toMatchObject({ caseCount: 1, openCaseCount: 0, jurisdiction: null });
    expect(entry?.erasedAt).toEqual(expect.any(String));
    const after = (await (await api(ws, `/api/v1/cases/${created.id}`)).json()) as {
      checks: Array<{ data: Record<string, unknown> }>;
      case: { dataRemovedAt: string | null; dataRetainedUntil: string | null };
    };
    expect(after.checks.every((c) => Object.keys(c.data).length === 0)).toBe(true);
    // The case says its data is gone, so the retention sweep has nothing left to do with it.
    expect(after.case.dataRemovedAt).toEqual(expect.any(String));
    expect(after.case.dataRetainedUntil).toBeNull();
    expect(await ruleReasons()).toEqual([]);
    const leftovers = await withTenant(t.testDb.runtime.db, ws.tenant, async (tx) => [
      ...(await tx.select().from(agentTraces).where(eq(agentTraces.caseId, created.id))),
      ...(await tx.select().from(recommendations).where(eq(recommendations.caseId, created.id))),
    ]);
    expect(leftovers).toEqual([]);

    // The decision stands, with the checks' outcomes and codes.
    const decision = (await (await api(ws, `/api/v1/cases/${created.id}/decision`)).json()) as {
      status: string;
      checks: Array<{ kind: string; reasonCodes: string[] }>;
    };
    expect(decision.status).toBe('declined');
    expect(decision.checks.find((c) => c.kind === 'id_document')?.reasonCodes).toContain('DOCUMENT_SPECIMEN');
    const [audit] = await withTenant(t.testDb.runtime.db, ws.tenant, (tx) =>
      tx
        .select({ reason: auditEvents.reason, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(and(eq(auditEvents.tenantId, ws.tenant), eq(auditEvents.action, 'subject.erased'))),
    );
    expect(audit).toMatchObject({
      reason: 'The customer asked us to delete their data.',
      metadata: { subjectId: created.subjectId, caseCount: 1, fileCount: 1 },
    });

    // An exported case says when its subject was erased.
    const exported = (await (await api(ws, `/api/v1/cases/${created.id}/export`)).json()) as {
      subject: { erasedAt: string | null };
    };
    expect(exported.subject.erasedAt).toEqual(expect.any(String));

    // Erasing again finds nothing left to delete, and does not fail.
    expect((await erase(ws, created.subjectId, 'Again.')).status).toBe(200);
  });

  it('leaves nothing in the workspace that names the person or the business', async () => {
    const ws = await newWorkspace('Erasure Sweep');
    // A list entry that resembles one of the company's directors, so screening records a match.
    const imported = await asAdmin(ws, '/api/v1/sanctions/import', {
      sourceList: 'Fixture Sanctions List',
      csv: 'id,name,type,program,nationality,birth_year\n1001,Daniel Reyes,individual,FIXTURE,CO,1961\n',
    });
    expect(imported.status).toBe(200);
    const person = await decidedCase(ws);
    const business = await decidedCase(ws, { subjectType: 'business', business: BUSINESS });
    const traces = [...PERSON_TRACES, ...BUSINESS_TRACES];
    // The sweep can see them before erasure, so its silence afterwards means something.
    const before = await workspaceRows(ws.tenant);
    for (const trace of ['eriksson', 'kestrelmoor', 'okafor']) {
      expect(before.some(({ row }) => row.includes(trace))).toBe(true);
    }
    expect(before.some(({ table, row }) => table === 'screening_matches' && row.includes('reyes'))).toBe(
      true,
    );

    await confirmIdentity(ws);
    expect((await erase(ws, person.subjectId)).status).toBe(200);
    expect((await erase(ws, business.subjectId)).status).toBe(200);

    const remaining = (await workspaceRows(ws.tenant)).flatMap(({ table, row }) =>
      traces.filter((trace) => row.includes(trace)).map((trace) => `${table}: ${trace}`),
    );
    expect(remaining).toEqual([]);
  });

  it('cannot erase another workspace’s person', async () => {
    const owner = await newWorkspace('Owner Workspace');
    const intruder = await newWorkspace('Other Workspace');
    const created = await decidedCase(owner);
    await confirmIdentity(intruder);
    expect((await erase(intruder, created.subjectId, 'Not ours.')).status).toBe(404);
    const detail = (await (await api(owner, `/api/v1/cases/${created.id}`)).json()) as {
      subject: { displayName: string };
    };
    expect(detail.subject.displayName).toBe(PERSON.fullName);
  });
});
