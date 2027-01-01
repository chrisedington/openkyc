import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, ICAO_SPECIMEN_MRZ_TD3, STARTER_KYC_WORKFLOW, hashSecret } from '@openkyc/core';
import {
  auditEvents,
  cases,
  checks,
  claimNextJob,
  enqueueJob,
  evidence,
  getOrCreateTenantDek,
  jobs,
  organizations,
  policies,
  subjects,
  withTenant,
  type ClaimedJob,
  type DbRuntime,
} from '@openkyc/db';
import { LocalEncryptedStorageAdapter } from '@openkyc/adapters';
import { enqueueDueRetentionPurges } from '@openkyc/pipeline';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { handleJob, type WorkerDeps } from './handlers.ts';

function makeJob(overrides: Partial<ClaimedJob>): ClaimedJob {
  return {
    id: `job_${randomUUID().slice(0, 8)}`,
    workerId: 'worker_test',
    tenantId: null,
    caseId: null,
    type: 'retention.purge',
    payload: {},
    attempts: 1,
    maxAttempts: 3,
    ...overrides,
  };
}

describe('@openkyc/worker job handlers', () => {
  let testDb: TestDatabase;
  let runtime: DbRuntime;
  let deps: WorkerDeps;
  let storageDir: string;
  let tenantId: string;
  let policyId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    runtime = testDb.runtime;
    storageDir = mkdtempSync(join(tmpdir(), 'openkyc-worker-test-'));
    deps = {
      runtime,
      pipeline: { allowFixtures: true },
      storage: new LocalEncryptedStorageAdapter(storageDir),
    };
    tenantId = `org_wrk_${randomUUID().slice(0, 8)}`;
    policyId = `pol_wrk_${randomUUID().slice(0, 8)}`;

    await runtime.db.insert(organizations).values({
      id: tenantId,
      name: 'Worker Test Corp',
      slug: `worker-test-${randomUUID().slice(0, 6)}`,
    });

    await withTenant(runtime.db, tenantId, async (tx) => {
      await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(policies).values({
        id: policyId,
        tenantId,
        slug: DEFAULT_KYC_POLICY.slug,
        version: 1,
        name: DEFAULT_KYC_POLICY.name,
        subjectType: 'person',
        config: DEFAULT_KYC_POLICY,
      });
    });
  });

  afterAll(async () => {
    if (testDb) {
      await testDb.drop();
    }
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('honours the latest applicant deadline and ignores late review alerts', async () => {
    const subId = `sub_wrk_${randomUUID().slice(0, 8)}`;
    const caseId = `case_wrk_${randomUUID().slice(0, 8)}`;

    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: 'Timer Test Applicant',
        jurisdiction: 'GB',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, { fullName: 'Timer Test Applicant' }),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'awaiting_applicant',
        applicantTokenHash: hashSecret(`tok_${caseId}`),
      });
    });

    const timer = { type: 'timer.applicant_timeout', tenantId, caseId } as const;
    // A worker claimed the first deadline just before a new round of evidence was requested.
    // The replacement transaction started first but acquired the case after the original writer.
    const { stale, current } = await withTenant(runtime.db, tenantId, async (tx) => {
      const stale = await enqueueJob(runtime.db, timer);
      expect((await claimNextJob(runtime.db, 'worker_test'))?.id).toBe(stale);
      const current = await enqueueJob(tx, timer);
      return { stale, current };
    });
    await handleJob(deps, makeJob({ ...timer, id: stale }));
    const [stillWaiting] = await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId))),
    );
    expect(stillWaiting?.state).toBe('awaiting_applicant');
    expect((await claimNextJob(runtime.db, 'worker_test'))?.id).toBe(current);
    await handleJob(deps, makeJob({ ...timer, id: current }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));
      expect(row?.state).toBe('expired');
    });

    const review = { type: 'timer.review_sla', tenantId, caseId } as const;
    const obsolete = await enqueueJob(runtime.db, review);
    await handleJob(deps, makeJob({ ...review, id: obsolete }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const evs = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.tenantId, tenantId)));
      expect(evs.some((e) => e.action === 'case.timer.review_sla_breached')).toBe(false);
    });
  });

  it('keeps reading the applicant upload when a case is investigated a second time', async () => {
    const subId = `sub_wrk_${randomUUID().slice(0, 8)}`;
    const caseId = `case_wrk_${randomUUID().slice(0, 8)}`;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: 'Anna Maria Eriksson',
        jurisdiction: 'UTO',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, {
          fullName: 'Anna Maria Eriksson',
          dateOfBirth: '1974-08-12',
          nationality: 'UTO',
        }),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'investigating',
        applicantTokenHash: hashSecret(`tok_${caseId}`),
      });
      await tx.insert(evidence).values({
        id: `ev_up_${randomUUID().slice(0, 8)}`,
        tenantId,
        caseId,
        citationNumber: 1,
        kind: 'document',
        title: 'Identity document · front',
        source: 'Captured by the applicant',
        storageKey: `${tenantId}/${caseId}/passport.enc`,
        metadata: { slot: 'id_front' },
        // What the upload route read from the photo, sealed as it stores it.
        encryptedPayload: runtime.crypto.encryptJson(dek, tenantId, {
          reading: {
            side: 'front',
            mrzLines: [...ICAO_SPECIMEN_MRZ_TD3],
            portraitFound: true,
            qualityProblems: [],
          },
        }),
      });
    });

    const idCheck = () =>
      withTenant(runtime.db, tenantId, async (tx) => {
        const [row] = await tx
          .select()
          .from(checks)
          .where(
            and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId), eq(checks.kind, 'id_document')),
          );
        return row;
      });

    await handleJob(deps, makeJob({ type: 'case.investigate', tenantId, caseId }));
    // The MRZ was read from the upload: the specimen passport is recognised.
    expect((await idCheck())?.detail).toMatch(/specimen/i);

    const [sla] = await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.caseId, caseId), eq(jobs.tenantId, tenantId), eq(jobs.type, 'timer.review_sla'))),
    );
    if (!sla) throw new Error('Review timer missing');
    await handleJob(deps, makeJob({ type: 'timer.review_sla', tenantId, caseId, id: sla.id }));
    const alerts = await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.caseId, caseId),
            eq(auditEvents.tenantId, tenantId),
            eq(auditEvents.action, 'case.timer.review_sla_breached'),
          ),
        ),
    );
    expect(alerts).toHaveLength(1);

    // The first run added its own evidence of kind `document`. Send the case back for a second run,
    // as a resubmission after a request for information would.
    await withTenant(runtime.db, tenantId, (tx) =>
      tx
        .update(cases)
        .set({ state: 'investigating' })
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId))),
    );
    await handleJob(deps, makeJob({ type: 'case.investigate', tenantId, caseId }));
    expect((await idCheck())?.detail).toMatch(/specimen/i);
  });

  it('purges expired evidence payloads on retention.purge and logs an append-only audit entry', async () => {
    const subId = `sub_ret_${randomUUID().slice(0, 8)}`;
    const caseId = `case_ret_${randomUUID().slice(0, 8)}`;
    const evId = `ev_ret_${randomUUID().slice(0, 8)}`;

    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: 'Retention Subject',
        jurisdiction: 'GB',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, { fullName: 'Retention Subject' }),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'approved',
      });
      await tx.insert(evidence).values({
        id: evId,
        tenantId,
        caseId,
        citationNumber: 1,
        kind: 'document',
        title: 'Expired Passport Scan',
        source: 'applicant_upload',
        encryptedPayload: runtime.crypto.encryptJson(dek, tenantId, { specimen: true }),
        storageKey: `${tenantId}/${caseId}/${evId}.enc`,
        expiresAt: new Date(Date.now() - 60_000),
      });
    });
    await deps.storage.putObject(
      `${tenantId}/${caseId}/${evId}.enc`,
      Buffer.from('sealed'),
      'application/octet-stream',
    );

    await handleJob(deps, makeJob({ type: 'retention.purge', tenantId }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const [ev] = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.id, evId), eq(evidence.tenantId, tenantId)));
      expect(ev?.encryptedPayload).toBeNull();
      expect(ev?.storageKey).toBeNull();
      expect((ev?.metadata as Record<string, unknown>)?.['purged']).toBe(true);
    });
    // The stored file is gone too, not just the reference to it.
    await expect(deps.storage.getObject(`${tenantId}/${caseId}/${evId}.enc`)).rejects.toThrow();
  });
  it('purges what it can when one stored file cannot be deleted, and keeps the rest for the next run', async () => {
    const subId = `sub_ret_${randomUUID().slice(0, 8)}`;
    const caseId = `case_ret_${randomUUID().slice(0, 8)}`;
    const [okId, stuckId] = [`ev_ok_${randomUUID().slice(0, 8)}`, `ev_stuck_${randomUUID().slice(0, 8)}`];
    const key = (id: string) => `${tenantId}/${caseId}/${id}.enc`;

    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: 'Retention Subject Two',
        jurisdiction: 'GB',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, { fullName: 'Retention Subject Two' }),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'approved',
      });
      for (const [n, id] of [okId, stuckId].entries()) {
        await tx.insert(evidence).values({
          id,
          tenantId,
          caseId,
          citationNumber: n + 1,
          kind: 'document',
          title: 'Expired scan',
          source: 'applicant_upload',
          storageKey: key(id),
          expiresAt: new Date(Date.now() - 60_000),
        });
      }
    });

    const failing: WorkerDeps = {
      ...deps,
      storage: {
        descriptor: deps.storage.descriptor,
        putObject: (k, data, type) => deps.storage.putObject(k, data, type),
        getObject: (k) => deps.storage.getObject(k),
        deleteObject: async (k) => {
          if (k === key(stuckId)) throw new Error('storage unavailable');
          await deps.storage.deleteObject(k);
        },
      },
    };
    await expect(handleJob(failing, makeJob({ type: 'retention.purge', tenantId }))).rejects.toThrow(
      /next run/,
    );

    await withTenant(runtime.db, tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));
      const ok = rows.find((r) => r.id === okId);
      const stuck = rows.find((r) => r.id === stuckId);
      expect(ok?.storageKey).toBeNull();
      expect(stuck?.storageKey).toBe(key(stuckId));
      expect(stuck?.expiresAt).not.toBeNull();
    });
  });

  it('queues one purge for each workspace with files past their date, and no second while it waits', async () => {
    const subId = `sub_due_${randomUUID().slice(0, 8)}`;
    const caseId = `case_due_${randomUUID().slice(0, 8)}`;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: 'Due Subject',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, { fullName: 'Due Subject' }),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'approved',
      });
      await tx.insert(evidence).values({
        id: `ev_due_${randomUUID().slice(0, 8)}`,
        tenantId,
        caseId,
        citationNumber: 1,
        kind: 'document',
        title: 'Scan past its date',
        source: 'applicant_upload',
        expiresAt: new Date(Date.now() - 60_000),
      });
    });
    const queued = () =>
      runtime.db
        .select({ id: jobs.id })
        .from(jobs)
        .where(and(eq(jobs.tenantId, tenantId), eq(jobs.type, 'retention.purge'), eq(jobs.status, 'queued')));

    // Nothing was past its date in 1970.
    expect(await enqueueDueRetentionPurges(runtime, new Date('1970-01-02'))).toBe(0);
    expect(await queued()).toHaveLength(0);

    expect(await enqueueDueRetentionPurges(runtime)).toBeGreaterThanOrEqual(1);
    await enqueueDueRetentionPurges(runtime);
    expect(await queued()).toHaveLength(1);
  });
});
