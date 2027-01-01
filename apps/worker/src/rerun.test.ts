import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  BuiltinDeviceIpAdapter,
  DeterministicDecisionAdapter,
  DeterministicModelAdapter,
  LocalEncryptedStorageAdapter,
  LocalSanctionsAdapter,
} from '@openkyc/adapters';
import { runCaseInvestigation } from '@openkyc/agents';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW, hashSecret } from '@openkyc/core';
import {
  agentRuns,
  applyCaseTransition,
  auditEvents,
  cases,
  checks,
  evidence,
  enqueueJob,
  getOrCreateTenantDek,
  jobs,
  organizations,
  policies,
  screeningMatches,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import {
  applicantFilesStored,
  investigateCase,
  persistInvestigation,
  purgeExpiredEvidence,
  readIdentityDocument,
  rereadIdentityPhotos,
} from '@openkyc/pipeline';
import { normaliseUpload } from '@openkyc/vision';
import { handleJob, type WorkerDeps } from './handlers.ts';

// Running a case's checks again (decision 0041): the identity photo is read afresh with the current
// reader, and a second run replaces what nobody reviewed while keeping what a person did.

const PASSPORT_PHOTO = new URL(
  '../../../packages/vision/test/fixtures/specimen-passport-photo.jpg',
  import.meta.url,
);
const PERSON = { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' };

let testDb: TestDatabase;
let runtime: DbRuntime;
let deps: WorkerDeps;
let storageDir: string;
const tenantId = `org_rerun_${randomUUID().slice(0, 8)}`;
const policyId = `pol_rerun_${randomUUID().slice(0, 8)}`;
const admin = { kind: 'reviewer', userId: 'user_admin', role: 'admin' } as const;

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  storageDir = mkdtempSync(join(tmpdir(), 'openkyc-rerun-test-'));
  deps = {
    runtime,
    pipeline: { allowFixtures: true },
    storage: new LocalEncryptedStorageAdapter(storageDir),
  };
  await runtime.db.insert(organizations).values({ id: tenantId, name: 'Rerun Corp', slug: tenantId });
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
  await testDb?.drop();
  if (storageDir) rmSync(storageDir, { recursive: true, force: true });
});

/** A submitted case whose passport photo is stored, with the reading an older reader made of it. */
async function submittedCase(staleReading: Record<string, unknown>) {
  const caseId = `case_rerun_${randomUUID().slice(0, 8)}`;
  const photoId = `ev_photo_${randomUUID().slice(0, 8)}`;
  const storageKey = `${tenantId}/${caseId}/${photoId}.enc`;
  const { jpeg } = await normaliseUpload(readFileSync(PASSPORT_PHOTO));
  await withTenant(runtime.db, tenantId, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    const subjectId = `sub_rerun_${randomUUID().slice(0, 8)}`;
    await tx.insert(subjects).values({
      id: subjectId,
      tenantId,
      kind: 'person',
      displayName: PERSON.fullName,
      encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, PERSON),
    });
    await tx.insert(cases).values({
      id: caseId,
      tenantId,
      referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
      subjectId,
      subjectType: 'person',
      policyId,
      policySnapshot: DEFAULT_KYC_POLICY,
      workflowSnapshot: STARTER_KYC_WORKFLOW,
      state: 'investigating',
      applicantTokenHash: hashSecret(`tok_${caseId}`),
    });
    await tx.insert(evidence).values({
      id: photoId,
      tenantId,
      caseId,
      citationNumber: 1,
      kind: 'document',
      title: 'Identity document · front',
      source: 'Captured by the applicant',
      mimeType: 'image/jpeg',
      storageKey,
      metadata: { slot: 'id_front' },
      encryptedPayload: runtime.crypto.encryptJson(dek, tenantId, { reading: staleReading }),
    });
    await deps.storage.putObject(
      storageKey,
      runtime.crypto.encryptBytes(dek, tenantId, jpeg),
      'application/octet-stream',
    );
  });
  return { caseId, photoId };
}

const investigateJob = (caseId: string, payload: Record<string, unknown>) =>
  handleJob(deps, {
    id: `job_${randomUUID().slice(0, 8)}`,
    workerId: 'worker_test',
    tenantId,
    caseId,
    type: 'case.investigate',
    payload,
    attempts: 1,
    maxAttempts: 3,
  });

const inTenant = <T>(read: Parameters<typeof withTenant<T>>[2]) => withTenant(runtime.db, tenantId, read);

/** A file past its keeping date, for the next retention sweep. */
const expire = (evidenceId: string) =>
  inTenant((tx) =>
    tx
      .update(evidence)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(evidence.id, evidenceId)),
  );

describe('running the checks again', () => {
  it('reads the identity photo afresh, so a reading the old reader missed counts', async () => {
    // The reader of the day found no machine-readable zone on the photo.
    const { caseId, photoId } = await submittedCase({
      side: 'front',
      portraitFound: true,
      qualityProblems: [],
    });
    await investigateJob(caseId, { caseId });
    const idCheck = () =>
      inTenant(
        async (tx) =>
          (
            await tx
              .select({ detail: checks.detail, reasonCodes: checks.reasonCodes })
              .from(checks)
              .where(and(eq(checks.caseId, caseId), eq(checks.kind, 'id_document')))
          )[0],
      );
    expect((await idCheck())?.reasonCodes).toContain('DOCUMENT_DATA_NOT_FOUND');

    const moved = await inTenant((tx) =>
      applyCaseTransition(tx, tenantId, caseId, { type: 'rerun_requested', uploadsAvailable: true }, admin),
    );
    expect(moved.ok && moved.state).toBe('investigating');
    const [queued] = await inTenant((tx) =>
      tx
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(and(eq(jobs.caseId, caseId), eq(jobs.type, 'case.investigate'), eq(jobs.status, 'queued'))),
    );
    expect(queued?.payload).toEqual({ caseId, rerun: true });

    await investigateJob(caseId, queued?.payload ?? {});
    expect((await idCheck())?.detail).toMatch(/specimen/i);
    expect((await idCheck())?.reasonCodes).not.toContain('DOCUMENT_DATA_NOT_FOUND');

    const stored = await inTenant(async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      const [row] = await tx.select().from(evidence).where(eq(evidence.id, photoId));
      return runtime.crypto.decryptJson<{ reading: { mrzLines?: string[] } }>(
        dek,
        tenantId,
        row?.encryptedPayload ?? '',
      );
    });
    expect(stored.reading.mrzLines).toHaveLength(2);
    const actions = await inTenant((tx) =>
      tx.select({ action: auditEvents.action }).from(auditEvents).where(eq(auditEvents.caseId, caseId)),
    );
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(['case.rerun_requested', 'case.documents_reread']),
    );
  });

  it('stops once retention has removed a file the checks read', async () => {
    const { caseId, photoId } = await submittedCase({ side: 'front', qualityProblems: [] });
    const stored = () => inTenant((tx) => applicantFilesStored(tx, tenantId, caseId));
    expect(await stored()).toBe(true);
    await expire(photoId);
    await purgeExpiredEvidence(runtime, deps.storage, tenantId);
    expect(await stored()).toBe(false);
  });

  it('never writes a reading back to a photo removed while it was being read', async () => {
    const { caseId, photoId } = await submittedCase({ side: 'front', qualityProblems: [] });
    await expire(photoId);
    // Retention runs between reading the photo and writing what was read.
    const readWhilePurged: typeof readIdentityDocument = async (image, side) => {
      await purgeExpiredEvidence(runtime, deps.storage, tenantId);
      return readIdentityDocument(image, side);
    };
    expect(await rereadIdentityPhotos(deps, tenantId, caseId, readWhilePurged)).toEqual({ reread: 0 });
    const [row] = await inTenant((tx) =>
      tx
        .select({ payload: evidence.encryptedPayload, metadata: evidence.metadata })
        .from(evidence)
        .where(eq(evidence.id, photoId)),
    );
    expect(row).toEqual({ payload: null, metadata: expect.objectContaining({ purged: true }) });
  });

  it('saves nothing from a run that a newer request superseded', async () => {
    const { caseId } = await submittedCase({ side: 'front', qualityProblems: [] });
    const queue = () =>
      inTenant((tx) =>
        enqueueJob(tx, { type: 'case.investigate', tenantId, caseId, payload: { caseId, rerun: true } }),
      );
    const older = await queue();
    const newer = await queue();
    // The older job neither writes readings nor saves results; the newer one does both.
    expect(await rereadIdentityPhotos(deps, tenantId, caseId, undefined, older)).toEqual({ reread: 0 });
    expect(await rereadIdentityPhotos(deps, tenantId, caseId, undefined, newer)).toEqual({ reread: 1 });
    const lookup = vi.spyOn(LocalSanctionsAdapter.prototype, 'coverage');
    try {
      expect(await investigateCase(deps, tenantId, caseId, { jobId: older })).toEqual({
        status: 'skipped',
        reason: 'superseded',
      });
      expect(lookup).not.toHaveBeenCalled();
    } finally {
      lookup.mockRestore();
    }
    const stateNow = async () =>
      (await inTenant((tx) => tx.select({ state: cases.state }).from(cases).where(eq(cases.id, caseId))))[0]
        ?.state;
    expect(await stateNow()).toBe('investigating');
    expect(await investigateCase(deps, tenantId, caseId, { jobId: newer })).toMatchObject({
      status: 'completed',
    });
    expect(await stateNow()).toBe('ready_for_review');
  });

  it('keeps the stored reading when the reader fails on the photo', async () => {
    const reading = { side: 'front', portraitFound: true, qualityProblems: [] };
    const { caseId } = await submittedCase(reading);
    const failing = () => Promise.reject(new Error('The image could not be decoded.'));
    expect(await rereadIdentityPhotos(deps, tenantId, caseId, failing)).toEqual({ reread: 0 });
  });

  it('keeps the stored reading when the photo can no longer be read', async () => {
    const reading = { side: 'front', portraitFound: true, qualityProblems: [] };
    const { caseId, photoId } = await submittedCase(reading);
    await inTenant((tx) =>
      tx
        .update(evidence)
        .set({ storageKey: `${tenantId}/gone.enc` })
        .where(eq(evidence.id, photoId)),
    );
    await investigateJob(caseId, { caseId, rerun: true });
    const actions = await inTenant((tx) =>
      tx.select({ action: auditEvents.action }).from(auditEvents).where(eq(auditEvents.caseId, caseId)),
    );
    expect(actions.map((a) => a.action)).not.toContain('case.documents_reread');
  });
});

describe('a second run of the investigation', () => {
  it('replaces matches nobody reviewed, keeps those a person did, and names each run’s sources', async () => {
    const { caseId } = await submittedCase({ side: 'front', qualityProblems: [] });
    let listedBirthYear: number | undefined;
    let screeningDown = false;
    // Each run is a fresh investigation, with its own sources and matches.
    const investigate = () => {
      const screening = new LocalSanctionsAdapter(async () =>
        ['Anna Maria Eriksson', 'Anna Maria Erikson'].map((primaryName, i) => ({
          id: `entry_${i}`,
          sourceList: 'Utopia list',
          category: 'sanctions' as const,
          entityType: 'person' as const,
          primaryName,
          aliases: [],
          programs: ['TEST'],
          ...(listedBirthYear ? { birthYear: listedBirthYear } : {}),
        })),
      );
      if (screeningDown) {
        screening.screen = () => Promise.reject(new Error('The list service is down.'));
      }
      return runCaseInvestigation(
        {
          caseId,
          tenantId,
          subjectType: 'person',
          person: PERSON,
          documents: [],
          policy: DEFAULT_KYC_POLICY,
          workflow: STARTER_KYC_WORKFLOW,
        },
        {
          registries: [],
          screening,
          media: null,
          decisionModel: new DeterministicDecisionAdapter(),
          llm: new DeterministicModelAdapter(),
          deviceIp: new BuiltinDeviceIpAdapter(),
        },
      );
    };
    expect((await investigate()).screeningMatches).toHaveLength(2);
    const persist = async () => {
      const output = await investigate();
      return inTenant(async (tx) => {
        const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
        return persistInvestigation(tx, { tenantId, caseId, tags: [] }, output, (value) =>
          runtime.crypto.encryptJson(dek, tenantId, value),
        );
      });
    };
    const matches = () =>
      inTenant((tx) =>
        tx
          .select({
            id: screeningMatches.id,
            status: screeningMatches.status,
            name: screeningMatches.matchedName,
          })
          .from(screeningMatches)
          .where(eq(screeningMatches.caseId, caseId)),
      );
    const review = (name: string, status: string) =>
      inTenant((tx) =>
        tx
          .update(screeningMatches)
          .set({ status })
          .where(and(eq(screeningMatches.caseId, caseId), eq(screeningMatches.matchedName, name))),
      );

    expect(await persist()).toEqual({ open: 2, confirmed: 0 });
    await review('Anna Maria Erikson', 'false_positive');
    expect(await persist()).toEqual({ open: 1, confirmed: 0 });
    expect((await matches()).map((m) => `${m.name}: ${m.status}`).toSorted()).toEqual([
      'Anna Maria Erikson: false_positive',
      'Anna Maria Eriksson: pending',
    ]);

    // A confirmed match stays and is counted, so the run cannot approve the case on its own.
    await review('Anna Maria Eriksson', 'confirmed_match');
    expect(await persist()).toEqual({ open: 0, confirmed: 1 });
    expect(await matches()).toHaveLength(2);

    // A hit whose list entry has changed since it was reviewed is a new hit for a person to review.
    listedBirthYear = 1974;
    expect(await persist()).toEqual({ open: 2, confirmed: 1 });
    expect((await matches()).map((m) => `${m.name}: ${m.status}`).toSorted()).toEqual([
      'Anna Maria Erikson: false_positive',
      'Anna Maria Erikson: pending',
      'Anna Maria Eriksson: confirmed_match',
      'Anna Maria Eriksson: pending',
    ]);

    // A run whose screening failed found nothing, and clears nothing the last run found.
    screeningDown = true;
    expect(await persist()).toEqual({ open: 2, confirmed: 1 });
    expect(await matches()).toHaveLength(4);

    // Nor does a run that did not screen this name at all, as when a registry did not return a
    // director this time: only the names a run screened have their open hits replaced.
    screeningDown = false;
    const elsewhere = { ...(await investigate()), screeningMatches: [], screenedNames: ['Lars Eriksson'] };
    const keptOpen = await inTenant(async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      return persistInvestigation(tx, { tenantId, caseId, tags: [] }, elsewhere, (value) =>
        runtime.crypto.encryptJson(dek, tenantId, value),
      );
    });
    expect(keptOpen).toEqual({ open: 2, confirmed: 1 });

    const runs = await inTenant((tx) =>
      tx.select({ id: agentRuns.id }).from(agentRuns).where(eq(agentRuns.caseId, caseId)),
    );
    const tagged = await inTenant((tx) =>
      tx.select({ metadata: evidence.metadata }).from(evidence).where(eq(evidence.caseId, caseId)),
    );
    const runIds = new Set(
      tagged.flatMap((row) => (typeof row.metadata['runId'] === 'string' ? [row.metadata['runId']] : [])),
    );
    expect(runIds).toEqual(new Set(runs.map((r) => r.id)));
  });
});
