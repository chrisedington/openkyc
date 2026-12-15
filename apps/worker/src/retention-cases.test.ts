import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, count, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW } from '@openkyc/core';
import {
  applyCaseTransition,
  auditEvents,
  cases,
  checks,
  evidence,
  getOrCreateTenantDek,
  jobs,
  organizations,
  subjects,
  users,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { LocalEncryptedStorageAdapter } from '@openkyc/adapters';
import { enqueueDueRetentionPurges, purgeExpiredCaseData } from '@openkyc/pipeline';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { handleJob, type WorkerDeps } from './handlers.ts';

// A closed case keeps what it holds about a person for its policy's period after it closes, then
// loses it as erasure would remove it; the record of what was decided and the audit log stay.

const DAY = 86_400_000;
const LONG_AGO = new Date('2016-01-01T00:00:00Z');

let testDb: TestDatabase;
let runtime: DbRuntime;
let deps: WorkerDeps;
let storageDir: string;
let tenantA: string;
let tenantB: string;

async function newTenant(name: string): Promise<string> {
  const id = `org_rc_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(organizations).values({ id, name, slug: `${name.toLowerCase()}-${id.slice(-6)}` });
  await withTenant(runtime.db, id, (tx) => getOrCreateTenantDek(tx, runtime.crypto, id));
  return id;
}

async function newSubject(tenantId: string): Promise<string> {
  const id = `sub_rc_${randomUUID().slice(0, 8)}`;
  await withTenant(runtime.db, tenantId, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    await tx.insert(subjects).values({
      id,
      tenantId,
      kind: 'person',
      displayName: 'Invented Applicant',
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, { fullName: 'Invented Applicant' }),
    });
  });
  return id;
}

/** An open case, opened years ago, holding a stored photo and a check's findings. */
async function openCase(
  tenantId: string,
  subjectId: string,
  keepDays: number,
  at: { state: 'awaiting_applicant' | 'in_review'; claimedByUserId?: string } = {
    state: 'awaiting_applicant',
  },
) {
  const id = `case_rc_${randomUUID().slice(0, 8)}`;
  const evId = `ev_rc_${randomUUID().slice(0, 8)}`;
  const key = `${tenantId}/${id}/${evId}.enc`;
  await withTenant(runtime.db, tenantId, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    await tx.insert(cases).values({
      id,
      tenantId,
      referenceCode: `KYC-${randomUUID().slice(0, 6).toUpperCase()}`,
      subjectId,
      subjectType: 'person',
      policySnapshot: {
        ...DEFAULT_KYC_POLICY,
        retention: { ...DEFAULT_KYC_POLICY.retention, extractedDataDays: keepDays },
      },
      workflowSnapshot: STARTER_KYC_WORKFLOW,
      state: at.state,
      claimedByUserId: at.claimedByUserId ?? null,
      createdAt: LONG_AGO,
    });
    await tx.insert(evidence).values({
      id: evId,
      tenantId,
      caseId: id,
      citationNumber: 1,
      kind: 'document',
      title: 'Invented passport photo',
      source: 'applicant_upload',
      encryptedPayload: runtime.crypto.encryptJson(dek, tenantId, { specimen: true }),
      storageKey: key,
    });
    await tx.insert(checks).values({
      id: `chk_rc_${randomUUID().slice(0, 8)}`,
      tenantId,
      caseId: id,
      kind: 'id_document',
      label: 'Identity document',
      status: 'passed',
      detail: 'Read INVENTED APPLICANT, born 1974-08-12.',
    });
  });
  await deps.storage.putObject(key, Buffer.from('sealed'), 'application/octet-stream');
  return { id, evId, key };
}

async function close(tenantId: string, caseId: string, at: Date) {
  const out = await withTenant(runtime.db, tenantId, (tx) =>
    applyCaseTransition(
      tx,
      tenantId,
      caseId,
      { type: 'withdrawn', reason: 'Invented test reason' },
      { kind: 'api' },
      at,
    ),
  );
  expect(out.ok).toBe(true);
}

async function stateOf(tenantId: string, c: { id: string; evId: string; key: string }) {
  return withTenant(runtime.db, tenantId, async (tx) => {
    const [row] = await tx.select().from(cases).where(eq(cases.id, c.id));
    const [ev] = await tx.select().from(evidence).where(eq(evidence.id, c.evId));
    const [chk] = await tx.select().from(checks).where(eq(checks.caseId, c.id));
    const [subject] = await tx
      .select()
      .from(subjects)
      .where(eq(subjects.id, row?.subjectId ?? ''));
    const [audit] = await tx
      .select({ n: count() })
      .from(auditEvents)
      .where(eq(auditEvents.tenantId, tenantId));
    const file = await deps.storage.getObject(c.key).then(
      () => true,
      () => false,
    );
    return {
      state: row?.state,
      removedAt: row?.dataRemovedAt ?? null,
      retainedUntil: row?.dataRetainedUntil ?? null,
      hasPayload: ev?.encryptedPayload !== null,
      checkDetail: chk?.detail,
      checkStatus: chk?.status,
      subjectErased: subject?.erasedAt !== null,
      auditCount: audit?.n ?? 0,
      file,
    };
  });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  storageDir = mkdtempSync(join(tmpdir(), 'openkyc-retention-test-'));
  deps = {
    runtime,
    pipeline: { allowFixtures: true },
    storage: new LocalEncryptedStorageAdapter(storageDir),
  };
  tenantA = await newTenant('Retention A');
  tenantB = await newTenant('Retention B');
});

afterAll(async () => {
  await testDb?.drop();
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

describe('closed cases keep personal data for their period, counted from closing', () => {
  it('keeps it a day before the period ends, removes it a day after, and does nothing the second time', async () => {
    const closedAt = new Date('2026-06-01T00:00:00Z');
    const c = await openCase(tenantA, await newSubject(tenantA), 30);
    await close(tenantA, c.id, closedAt);
    expect((await stateOf(tenantA, c)).retainedUntil).toEqual(new Date(closedAt.getTime() + 30 * DAY));

    // Opened ten years ago, but closed only 29 days ago: still inside its period.
    expect(
      await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date(closedAt.getTime() + 29 * DAY)),
    ).toEqual({ removed: 0, failed: 0 });
    const before = await stateOf(tenantA, c);
    expect(before).toMatchObject({ hasPayload: true, file: true, removedAt: null, subjectErased: false });

    const after31 = new Date(closedAt.getTime() + 31 * DAY);
    expect(await purgeExpiredCaseData(runtime, deps.storage, tenantA, after31)).toEqual({
      removed: 1,
      failed: 0,
    });
    const after = await stateOf(tenantA, c);
    expect(after).toMatchObject({
      state: 'withdrawn',
      removedAt: after31,
      retainedUntil: null,
      hasPayload: false,
      file: false,
      checkDetail: '[Erased]',
      // The check's result stays: it is the record of what was decided.
      checkStatus: 'passed',
      // This was the person's only case, so they go too.
      subjectErased: true,
    });
    // The audit log only grows: one entry for the removal, on the case.
    expect(after.auditCount).toBe(before.auditCount + 1);
    const [entry] = await withTenant(runtime.db, tenantA, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, c.id), eq(auditEvents.action, 'retention.case_data_removed'))),
    );
    expect(entry?.actorKind).toBe('scheduler');

    expect(
      await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date(after31.getTime() + DAY)),
    ).toEqual({
      removed: 0,
      failed: 0,
    });
    expect((await stateOf(tenantA, c)).auditCount).toBe(after.auditCount);
  });

  it('dates a case from the moment it closes, however it closes, and not before', async () => {
    const closedAt = new Date('2026-06-01T00:00:00Z');
    const until = new Date(closedAt.getTime() + 30 * DAY);
    const reviewer = `usr_rc_${randomUUID().slice(0, 8)}`;
    await runtime.db
      .insert(users)
      .values({ id: reviewer, name: 'Invented Reviewer', email: `${reviewer}@example.test` });
    const decide = async (outcome: 'approved' | 'declined') => {
      const c = await openCase(tenantA, await newSubject(tenantA), 30, {
        state: 'in_review',
        claimedByUserId: reviewer,
      });
      expect((await stateOf(tenantA, c)).retainedUntil).toBeNull();
      const out = await withTenant(runtime.db, tenantA, (tx) =>
        applyCaseTransition(
          tx,
          tenantA,
          c.id,
          {
            type: 'decided',
            outcome,
            reason: 'Invented test reason',
            ...(outcome === 'declined' ? { declineReason: 'REQUIREMENTS_NOT_MET' as const } : {}),
          },
          { kind: 'reviewer', userId: reviewer, role: 'admin' },
          closedAt,
        ),
      );
      expect(out.ok).toBe(true);
      return stateOf(tenantA, c);
    };
    expect(await decide('approved')).toMatchObject({ state: 'approved', retainedUntil: until });
    expect(await decide('declined')).toMatchObject({ state: 'declined', retainedUntil: until });

    const lapsed = await openCase(tenantA, await newSubject(tenantA), 30);
    await withTenant(runtime.db, tenantA, (tx) =>
      applyCaseTransition(
        tx,
        tenantA,
        lapsed.id,
        { type: 'applicant_timed_out' },
        { kind: 'scheduler' },
        closedAt,
      ),
    );
    expect(await stateOf(tenantA, lapsed)).toMatchObject({ state: 'expired', retainedUntil: until });
  });

  it('finishes a case whose files went in an earlier run that then stopped', async () => {
    const closedAt = new Date('2026-06-01T00:00:00Z');
    const tenant = await newTenant('Retention C');
    const c = await openCase(tenant, await newSubject(tenant), 30);
    await close(tenant, c.id, closedAt);
    await deps.storage.deleteObject(c.key);
    expect(
      await purgeExpiredCaseData(runtime, deps.storage, tenant, new Date(closedAt.getTime() + 31 * DAY)),
    ).toEqual({
      removed: 1,
      failed: 0,
    });
    expect(await stateOf(tenant, c)).toMatchObject({ hasPayload: false, file: false });
  });

  it('never removes anything from an open case, whatever its dates say', async () => {
    const c = await openCase(tenantA, await newSubject(tenantA), 30);
    // Even a date left on an open case by mistake does not make it due.
    await withTenant(runtime.db, tenantA, (tx) =>
      tx.update(cases).set({ dataRetainedUntil: LONG_AGO }).where(eq(cases.id, c.id)),
    );
    await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date('2040-01-01T00:00:00Z'));
    expect(await stateOf(tenantA, c)).toMatchObject({ hasPayload: true, file: true, removedAt: null });
  });

  it('keeps a person while another of their cases is open or still holds their data', async () => {
    const closedAt = new Date('2026-06-01T00:00:00Z');
    const subject = await newSubject(tenantA);
    const short = await openCase(tenantA, subject, 30);
    const long = await openCase(tenantA, subject, 365);
    await close(tenantA, short.id, closedAt);
    await close(tenantA, long.id, closedAt);

    await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date(closedAt.getTime() + 31 * DAY));
    expect(await stateOf(tenantA, short)).toMatchObject({ hasPayload: false, subjectErased: false });
    expect(await stateOf(tenantA, long)).toMatchObject({ hasPayload: true, file: true });

    await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date(closedAt.getTime() + 366 * DAY));
    expect(await stateOf(tenantA, long)).toMatchObject({ hasPayload: false, subjectErased: true });

    // A person with a case still open stays, however old their closed one.
    const returning = await newSubject(tenantA);
    const old = await openCase(tenantA, returning, 30);
    await close(tenantA, old.id, closedAt);
    await openCase(tenantA, returning, 30);
    await purgeExpiredCaseData(runtime, deps.storage, tenantA, new Date(closedAt.getTime() + 31 * DAY));
    expect(await stateOf(tenantA, old)).toMatchObject({ hasPayload: false, subjectErased: false });
  });

  it('works on one workspace at a time, and the timer queues each workspace with cases due', async () => {
    const closedAt = new Date('2026-06-01T00:00:00Z');
    const theirs = await openCase(tenantB, await newSubject(tenantB), 30);
    await close(tenantB, theirs.id, closedAt);
    const later = new Date(closedAt.getTime() + 31 * DAY);

    await purgeExpiredCaseData(runtime, deps.storage, tenantA, later);
    expect(await stateOf(tenantB, theirs)).toMatchObject({ hasPayload: true, file: true });

    await enqueueDueRetentionPurges(runtime, later);
    const queued = await runtime.db
      .select({ tenantId: jobs.tenantId })
      .from(jobs)
      .where(and(eq(jobs.type, 'retention.purge'), eq(jobs.tenantId, tenantB)));
    expect(queued).toHaveLength(1);
  });

  it('runs in the worker’s retention job', async () => {
    const c = await openCase(tenantB, await newSubject(tenantB), 30);
    await close(tenantB, c.id, new Date(Date.now() - 31 * DAY));
    await handleJob(deps, {
      id: `job_${randomUUID().slice(0, 8)}`,
      workerId: 'worker_test',
      tenantId: tenantB,
      caseId: null,
      type: 'retention.purge',
      payload: {},
      attempts: 1,
      maxAttempts: 3,
    });
    expect(await stateOf(tenantB, c)).toMatchObject({ hasPayload: false, file: false });
  });
});
