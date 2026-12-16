import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyCaseTransition, auditEvents, cases, evidence, withTenant } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// Running a case's checks again (decision 0041): only an owner or admin of the case's own
// workspace, only for a case waiting in the queue, and only while the applicant's files remain.

let t: TestServer;

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  return {
    tenantId,
    key: await t.createApiKey(tenantId, ['cases:read', 'cases:write']),
    admin: (await t.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await t.signInMember(tenantId, 'reviewer')).cookie,
  };
}

/** A person's case, submitted and investigated, waiting in the review queue. */
async function queuedCase(ws: Awaited<ReturnType<typeof workspace>>): Promise<string> {
  const res = await t.request(
    '/api/v1/cases',
    withAuth(
      { apiKey: ws.key },
      { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Anna Maria Eriksson' } } },
    ),
  );
  const { id } = (await res.json()) as { id: string };
  await withTenant(t.server.runtime.db, ws.tenantId, async (tx) => {
    await applyCaseTransition(
      tx,
      ws.tenantId,
      id,
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
    );
    await applyCaseTransition(
      tx,
      ws.tenantId,
      id,
      {
        type: 'investigation_completed',
        allChecksPassed: false,
        riskLevel: 'medium',
        possibleMatchCount: 0,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
    );
  });
  return id;
}

const rerun = (cookie: string, caseId: string, body: unknown = {}) =>
  t.request(`/api/v1/cases/${caseId}/rerun`, withAuth({ cookie }, { method: 'POST', body }));

const stateOf = async (tenantId: string, caseId: string) =>
  (
    await withTenant(t.server.runtime.db, tenantId, (tx) =>
      tx
        .select({ state: cases.state })
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId))),
    )
  )[0]?.state;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('running a case’s checks again', () => {
  it('lets an admin send a queued case through the checks again, and records why', async () => {
    const ws = await workspace('Rerun A');
    const caseId = await queuedCase(ws);
    const res = await rerun(ws.admin, caseId, { reason: 'Screening was set up after the case arrived' });
    expect(res.status).toBe(200);
    // The run happens inline on this server, and the case is back in the queue with fresh results.
    expect(await res.json()).toEqual({ status: 'in_review', state: 'ready_for_review' });
    const audit = await withTenant(t.server.runtime.db, ws.tenantId, (tx) =>
      tx
        .select({ action: auditEvents.action, reason: auditEvents.reason })
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.action, 'case.rerun_requested'))),
    );
    expect(audit).toEqual([
      { action: 'case.rerun_requested', reason: 'Screening was set up after the case arrived' },
    ]);
  });

  it('is for an owner or admin only', async () => {
    const ws = await workspace('Rerun B');
    const caseId = await queuedCase(ws);
    expect((await rerun(ws.reviewer, caseId)).status).toBe(403);
    expect(await stateOf(ws.tenantId, caseId)).toBe('ready_for_review');
  });

  it('never reaches another workspace’s case', async () => {
    const a = await workspace('Rerun C');
    const b = await workspace('Rerun D');
    const caseId = await queuedCase(a);
    expect((await rerun(b.admin, caseId)).status).toBe(404);
    expect(await stateOf(a.tenantId, caseId)).toBe('ready_for_review');
  });

  it('refuses a case a reviewer holds, and one whose files are gone', async () => {
    const ws = await workspace('Rerun E');
    const claimed = await queuedCase(ws);
    expect(
      (
        await t.request(
          `/api/v1/cases/${claimed}/claim`,
          withAuth({ cookie: ws.reviewer }, { method: 'POST' }),
        )
      ).status,
    ).toBe(200);
    const held = await rerun(ws.admin, claimed);
    expect(held.status).toBe(409);
    expect(await stateOf(ws.tenantId, claimed)).toBe('in_review');

    const purged = await queuedCase(ws);
    await withTenant(t.server.runtime.db, ws.tenantId, (tx) =>
      tx.insert(evidence).values({
        id: `ev_purged_${purged.slice(-8)}`,
        tenantId: ws.tenantId,
        caseId: purged,
        citationNumber: 1,
        kind: 'document',
        title: 'Identity document · front',
        source: 'Captured by the applicant',
        // Retention removed the file and its reading; the row stays on record.
        storageKey: null,
        metadata: { slot: 'id_front' },
      }),
    );
    const gone = await rerun(ws.admin, purged);
    expect(gone.status).toBe(409);
    expect(((await gone.json()) as { message: string }).message).toMatch(/files have been removed/);
    expect(await stateOf(ws.tenantId, purged)).toBe('ready_for_review');

    // A frame kept from the selfie counts too: without it the face check would have nothing.
    const noSelfie = await queuedCase(ws);
    await withTenant(t.server.runtime.db, ws.tenantId, (tx) =>
      tx.insert(evidence).values({
        id: `ev_frame_${noSelfie.slice(-8)}`,
        tenantId: ws.tenantId,
        caseId: noSelfie,
        citationNumber: 1,
        kind: 'selfie',
        title: 'Selfie · facing the camera',
        source: 'Captured by the applicant',
        storageKey: null,
        metadata: { livenessSessionId: 'lv_gone', pose: 'center' },
      }),
    );
    expect((await rerun(ws.admin, noSelfie)).status).toBe(409);
  });

  it('takes no more than a short reason, refuses a body that is not JSON, and needs none', async () => {
    const ws = await workspace('Rerun F');
    const caseId = await queuedCase(ws);
    expect((await rerun(ws.admin, caseId, { reason: 'x'.repeat(1001) })).status).toBe(400);
    const send = (body?: string) =>
      t.request(`/api/v1/cases/${caseId}/rerun`, {
        method: 'POST',
        headers: { Cookie: ws.admin, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body }),
      });
    expect((await send('{"reason":')).status).toBe(400);
    expect(await stateOf(ws.tenantId, caseId)).toBe('ready_for_review');
    expect((await send()).status).toBe(200);
  });
});
