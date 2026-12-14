import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW, verifyAuditChain } from '@openkyc/core';
import {
  applyCaseTransition,
  claimNextJob,
  completeJob,
  createDb,
  enqueueJob,
  EnvelopeCrypto,
  failJob,
  getOrCreateTenantDek,
  runMigrations,
  withTenant,
  type DbRuntime,
} from '../src/index.ts';
import * as schema from '../src/schema.ts';

const TEST_DB_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

describe('EnvelopeCrypto', () => {
  it('wraps tenant DEKs, encrypts/decrypts JSON and bytes, and rejects cross-tenant AAD', () => {
    const crypto = new EnvelopeCrypto({ primaryKey: 'test-primary-key-32-bytes-minimum-len' });
    const { dek, wrappedDek } = crypto.generateWrappedDek('tenant-a');
    expect(crypto.unwrapDek('tenant-a', wrappedDek).equals(dek)).toBe(true);
    expect(() => crypto.unwrapDek('tenant-b', wrappedDek)).toThrow();

    const sealed = crypto.encryptJson(dek, 'tenant-a', { fullName: 'Anna Eriksson' });
    expect(crypto.decryptJson<{ fullName: string }>(dek, 'tenant-a', sealed).fullName).toBe('Anna Eriksson');
    expect(() => crypto.decryptJson(dek, 'tenant-b', sealed)).toThrow();

    const blob = crypto.encryptBytes(dek, 'tenant-a', Buffer.from('specimen-passport-bytes'));
    expect(crypto.decryptBytes(dek, 'tenant-a', blob).toString('utf8')).toBe('specimen-passport-bytes');
    expect(() => crypto.decryptBytes(dek, 'tenant-b', blob)).toThrow();

    const rotated = new EnvelopeCrypto({
      primaryKey: 'brand-new-rotated-kek-for-2027-prod',
      readKeys: ['test-primary-key-32-bytes-minimum-len'],
    });
    expect(rotated.unwrapDek('tenant-a', wrappedDek).equals(dek)).toBe(true);
  });
});

describe('PostgreSQL schema, RLS, append-only audit log, jobs, and transitions', () => {
  let runtime: DbRuntime;
  let rlsRuntime: DbRuntime;
  let dbAvailable = false;

  beforeAll(async () => {
    runtime = createDb(TEST_DB_URL);
    try {
      await runtime.pool.query('SELECT 1');
      dbAvailable = true;
    } catch {
      dbAvailable = false;
      return;
    }
    await runMigrations(runtime.pool);

    // Create a non-superuser role to verify PostgreSQL RLS enforcement directly
    await runtime.pool.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'openkyc_rls_test') THEN
          CREATE ROLE openkyc_rls_test LOGIN PASSWORD 'rls_test_pw' NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO openkyc_rls_test;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO openkyc_rls_test;
    `);

    const rlsUrl = TEST_DB_URL.replace(/\/\/[^@]+@/, '//openkyc_rls_test:rls_test_pw@');
    rlsRuntime = createDb(rlsUrl);
  });

  afterAll(async () => {
    await rlsRuntime?.close();
    await runtime?.close();
  });

  it('enforces row-level security isolation between tenants and blocks audit mutation', async () => {
    if (!dbAvailable) return;

    const tA = `org_rls_a_${Date.now()}`;
    const tB = `org_rls_b_${Date.now()}`;
    const uA = `usr_rls_a_${Date.now()}`;

    await runtime.db.insert(schema.organizations).values([
      { id: tA, name: 'Tenant Alpha', slug: tA },
      { id: tB, name: 'Tenant Beta', slug: tB },
    ]);
    await runtime.db.insert(schema.users).values({
      id: uA,
      name: 'Reviewer Alpha',
      email: `${uA}@example.com`,
    });

    const caseIdA = `case_a_${Date.now()}`;
    const subIdA = `sub_a_${Date.now()}`;

    await withTenant(rlsRuntime.db, tA, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, rlsRuntime.crypto, tA);
      await tx.insert(schema.subjects).values({
        id: subIdA,
        tenantId: tA,
        kind: 'person',
        displayName: 'Anna Maria Eriksson',
        encryptedProfile: rlsRuntime.crypto.encryptJson(dek, tA, { fullName: 'Anna Maria Eriksson' }),
      });
      await tx.insert(schema.cases).values({
        id: caseIdA,
        tenantId: tA,
        referenceCode: 'KYC-9001',
        subjectId: subIdA,
        subjectType: 'person',
        state: 'awaiting_applicant',
        policySnapshot: DEFAULT_KYC_POLICY,
        workflowSnapshot: STARTER_KYC_WORKFLOW,
      });

      const t1 = await applyCaseTransition(
        tx,
        tA,
        caseIdA,
        { type: 'applicant_submitted', requiredInputsPresent: true },
        { kind: 'applicant' },
      );
      expect(t1.ok && t1.state).toBe('investigating');

      const t2 = await applyCaseTransition(
        tx,
        tA,
        caseIdA,
        {
          type: 'investigation_completed',
          allChecksPassed: true,
          riskLevel: 'medium',
          possibleMatchCount: 1,
          confirmedSanctionsCount: 0,
        },
        { kind: 'worker' },
      );
      expect(t2.ok && t2.state).toBe('ready_for_review');
    });

    // Verify Tenant B cannot see Tenant A's case EVEN WITHOUT a WHERE tenant_id filter!
    const leakedRows = await withTenant(rlsRuntime.db, tB, async (tx) =>
      tx.select({ id: schema.cases.id }).from(schema.cases).where(eq(schema.cases.id, caseIdA)),
    );
    expect(leakedRows).toHaveLength(0);

    // Verify Tenant A sees its own case and valid SHA-256 audit hash chain
    await withTenant(rlsRuntime.db, tA, async (tx) => {
      const ownRows = await tx
        .select({ id: schema.cases.id, state: schema.cases.state })
        .from(schema.cases)
        .where(eq(schema.cases.id, caseIdA));
      expect(ownRows).toHaveLength(1);
      expect(ownRows[0]?.state).toBe('ready_for_review');

      const auditRows = await tx
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.caseId, caseIdA))
        .orderBy(schema.auditEvents.createdAt);
      expect(auditRows.length).toBeGreaterThanOrEqual(2);

      const chain = verifyAuditChain(
        auditRows.map((a) => ({
          id: a.id,
          prevHash: a.prevHash,
          entryHash: a.entryHash,
          payload: {
            id: a.id,
            tenantId: a.tenantId,
            caseId: a.caseId,
            action: a.action,
            actorKind: a.actorKind,
            actorUserId: a.actorUserId,
            previousState: a.previousState,
            newState: a.newState,
            reason: a.reason,
            metadata: a.metadata,
            createdAt: a.createdAt.toISOString(),
          },
        })),
      );
      expect(chain.valid).toBe(true);
    });

    // Verify append-only trigger blocks UPDATE and DELETE on audit_events
    await expect(
      runtime.pool.query(`UPDATE audit_events SET reason = 'tampered' WHERE case_id = $1`, [caseIdA]),
    ).rejects.toThrow(/append-only/);
    await expect(
      runtime.pool.query(`DELETE FROM audit_events WHERE case_id = $1`, [caseIdA]),
    ).rejects.toThrow(/append-only/);
  });

  it('claims durable Postgres jobs with SKIP LOCKED, retries, and completes', async () => {
    if (!dbAvailable) return;

    await runtime.db.execute(sql`DELETE FROM jobs WHERE idempotency_key LIKE 'test-job-%'`);
    const key = `test-job-${Date.now()}`;
    const id1 = await enqueueJob(runtime.db, {
      type: 'sanctions.sync',
      idempotencyKey: key,
      payload: { source: 'test' },
      maxAttempts: 2,
    });
    const id2 = await enqueueJob(runtime.db, {
      type: 'sanctions.sync',
      idempotencyKey: key,
      payload: { source: 'test' },
      maxAttempts: 2,
    });
    expect(id2).toBe(id1);

    // Ensure our test job is runnable right now
    let claimed = await claimNextJob(runtime.db, 'worker-test-1');
    while (claimed && claimed.id !== id1) {
      await completeJob(runtime.db, claimed.id);
      claimed = await claimNextJob(runtime.db, 'worker-test-1');
    }
    expect(claimed?.id).toBe(id1);
    if (!claimed) return;

    await failJob(runtime.db, claimed, 'simulated transient error');
    const [afterFail] = await runtime.db.select().from(schema.jobs).where(eq(schema.jobs.id, id1));
    expect(afterFail?.status).toBe('queued');
    expect(afterFail?.attempts).toBe(1);

    await completeJob(runtime.db, id1);
    const [afterComplete] = await runtime.db.select().from(schema.jobs).where(eq(schema.jobs.id, id1));
    expect(afterComplete?.status).toBe('completed');
  });
});
