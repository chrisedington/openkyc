import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW, hashSecret } from '@openkyc/core';
import {
  auditEvents,
  cases,
  checks,
  evidence,
  getOrCreateTenantDek,
  organizations,
  policies,
  subjects,
  withTenant,
  type DbRuntime,
} from '@openkyc/db';
import { LocalEncryptedStorageAdapter } from '@openkyc/adapters';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { textPdf } from '@openkyc/vision/testing';
import { handleJob, type WorkerDeps } from './handlers.ts';

describe('a proof of address sent as a PDF', () => {
  let testDb: TestDatabase;
  let runtime: DbRuntime;
  let deps: WorkerDeps;
  let storageDir: string;
  const tenantId = `org_poa_${randomUUID().slice(0, 8)}`;
  const policyId = `pol_poa_${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    runtime = testDb.runtime;
    storageDir = mkdtempSync(join(tmpdir(), 'openkyc-poa-test-'));
    deps = {
      runtime,
      pipeline: { allowFixtures: true },
      storage: new LocalEncryptedStorageAdapter(storageDir),
    };
    await runtime.db.insert(organizations).values({ id: tenantId, name: 'Utopia Lettings', slug: tenantId });
    await withTenant(runtime.db, tenantId, (tx) =>
      tx.insert(policies).values({
        id: policyId,
        tenantId,
        slug: DEFAULT_KYC_POLICY.slug,
        version: 1,
        name: DEFAULT_KYC_POLICY.name,
        subjectType: 'person',
        config: DEFAULT_KYC_POLICY,
      }),
    );
  });

  afterAll(async () => {
    if (testDb) await testDb.drop();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  const SENT = new Date('2026-12-16T10:00:00Z');
  const STATEMENT = textPdf([
    [
      'Utopia Water Company',
      'Customer reference UW-4471',
      'Statement date: 2 December 2026',
      'Anna Maria Eriksson',
      '12 Harbour Lane',
      'Port Utopia',
      'UT1 2AB',
      'Amount due: 42.10',
    ],
  ]);

  const ADDRESS = { line1: '12 Harbour Lane', city: 'Port Utopia', postalCode: 'UT1 2AB', country: 'UTO' };
  const TRUSTING = {
    ...DEFAULT_KYC_POLICY,
    autoApprove: { ...DEFAULT_KYC_POLICY.autoApprove, trustAddressProof: true },
  };

  const investigateWithStatement = async (address?: Record<string, string>, policy = DEFAULT_KYC_POLICY) => {
    const subId = `sub_poa_${randomUUID().slice(0, 8)}`;
    const caseId = `case_poa_${randomUUID().slice(0, 8)}`;
    const evId = `ev_poa_${randomUUID().slice(0, 8)}`;
    const storageKey = `${tenantId}/${caseId}/${evId}.enc`;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      const profile = {
        fullName: 'Anna Maria Eriksson',
        dateOfBirth: '1974-08-12',
        nationality: 'UTO',
        address,
      };
      await tx.insert(subjects).values({
        id: subId,
        tenantId,
        kind: 'person',
        displayName: profile.fullName,
        jurisdiction: 'UTO',
        encryptedProfile: runtime.crypto.encryptJson(dek, tenantId, profile),
      });
      await tx.insert(cases).values({
        id: caseId,
        tenantId,
        referenceCode: `KYC-${randomUUID().slice(0, 4).toUpperCase()}`,
        subjectId: subId,
        subjectType: 'person',
        policyId,
        policySnapshot: policy,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
        state: 'investigating',
        applicantTokenHash: hashSecret(`tok_${caseId}`),
      });
      await tx.insert(evidence).values({
        id: evId,
        tenantId,
        caseId,
        citationNumber: 1,
        kind: 'document',
        title: 'Proof of address',
        source: 'Captured by the applicant',
        storageKey,
        mimeType: 'application/pdf',
        metadata: { slot: 'proof_of_address' },
        createdAt: SENT,
      });
      await deps.storage.putObject(
        storageKey,
        runtime.crypto.encryptBytes(dek, tenantId, Buffer.from(STATEMENT)),
        'application/octet-stream',
      );
    });
    await handleJob(deps, {
      id: `job_${randomUUID().slice(0, 8)}`,
      workerId: 'worker_test',
      tenantId,
      caseId,
      type: 'case.investigate',
      payload: {},
      attempts: 1,
      maxAttempts: 3,
    });
    return withTenant(runtime.db, tenantId, async (tx) => {
      const caseChecks = await tx
        .select()
        .from(checks)
        .where(and(eq(checks.caseId, caseId), eq(checks.tenantId, tenantId)));
      const caseEvidence = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, tenantId)));
      const caseAudit = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.tenantId, tenantId)));
      return {
        check: caseChecks.find((row) => row.kind === 'proof_of_address'),
        stored: JSON.stringify([caseChecks, caseEvidence, caseAudit]),
      };
    });
  };

  it('passes where the policy trusts a reading, and stores none of the text', async () => {
    const { check, stored } = await investigateWithStatement(ADDRESS, TRUSTING);
    expect(check).toMatchObject({ status: 'passed', reasonCodes: [] });
    expect(check?.detail).toMatch(/14 days before it was sent/);
    expect(stored).not.toMatch(/Utopia Water|UW-4471|Harbour/);
  });

  it('asks a person to confirm it looks genuine under the starter policy', async () => {
    const { check, stored } = await investigateWithStatement(ADDRESS);
    expect(check).toMatchObject({ status: 'review', reasonCodes: ['PROOF_OF_ADDRESS_NOT_ACCEPTED'] });
    expect(check?.detail).toMatch(
      /states the applicant's name, the address the business sent and a date 14 days/,
    );
    expect(stored).not.toMatch(/Utopia Water|UW-4471|Harbour/);
  });

  it('goes to a person when the business sent no address, saying what was found', async () => {
    const { check } = await investigateWithStatement();
    expect(check).toMatchObject({
      status: 'review',
      reasonCodes: ['PROOF_OF_ADDRESS_NO_DECLARED_ADDRESS'],
    });
    expect(check?.detail).toMatch(/states the applicant's name and a date 14 days before it was sent/);
  });
});
