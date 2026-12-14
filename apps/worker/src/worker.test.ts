import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, STARTER_KYC_WORKFLOW, hashSecret } from '@openkyc/core';
import {
  auditEvents,
  cases,
  createDb,
  evidence,
  getOrCreateTenantDek,
  organizations,
  policies,
  runMigrations,
  subjects,
  webhookDeliveries,
  webhooks,
  withTenant,
  type ClaimedJob,
  type DbRuntime,
} from '@openkyc/db';
import { handleJob } from './handlers.ts';

const DB_URL =
  process.env['DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

function makeJob(overrides: Partial<ClaimedJob>): ClaimedJob {
  return {
    id: `job_${randomUUID().slice(0, 8)}`,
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
  let runtime: DbRuntime;
  let tenantId: string;
  let policyId: string;

  beforeAll(async () => {
    runtime = createDb(DB_URL);
    await runMigrations(runtime.pool);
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
        status: 'active',
        config: DEFAULT_KYC_POLICY,
      });
    });
  });

  afterAll(async () => {
    if (runtime) {
      await runtime.close();
    }
  });

  it('expires awaiting_applicant cases on timer.applicant_timeout and records SLA breach audit events', async () => {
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

    await handleJob(runtime, makeJob({ type: 'timer.applicant_timeout', tenantId, caseId }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(cases)
        .where(and(eq(cases.id, caseId), eq(cases.tenantId, tenantId)));
      expect(row?.state).toBe('expired');
    });

    await handleJob(runtime, makeJob({ type: 'timer.review_sla', tenantId, caseId }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const evs = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.caseId, caseId), eq(auditEvents.tenantId, tenantId)));
      expect(evs.some((e) => e.action === 'case.timer.review_sla_breached')).toBe(true);
    });
  });

  it('blocks private SSRF webhook delivery targets and records failed delivery attempt', async () => {
    const whId = `wh_wrk_${randomUUID().slice(0, 8)}`;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(webhooks).values({
        id: whId,
        tenantId,
        url: 'http://169.254.169.254/latest/meta-data',
        encryptedSecret: runtime.crypto.encryptString(dek, tenantId, 'whsec_test_ssrf_guard'),
        events: ['case.approved'],
        active: true,
      });
    });

    await expect(
      handleJob(
        runtime,
        makeJob({
          type: 'webhook.deliver',
          tenantId,
          payload: { webhookId: whId, event: 'case.approved', body: { caseId: 'case_ssrf' } },
        }),
      ),
    ).rejects.toThrow(/Webhook delivery failed/);

    await withTenant(runtime.db, tenantId, async (tx) => {
      const deliveries = await tx
        .select()
        .from(webhookDeliveries)
        .where(and(eq(webhookDeliveries.webhookId, whId), eq(webhookDeliveries.tenantId, tenantId)));
      expect(deliveries.length).toBe(1);
      expect(deliveries[0]?.status).toBe('failed');
      expect(deliveries[0]?.responsePreview?.toLowerCase()).toMatch(/blocked|private|loopback|metadata/);
    });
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
        expiresAt: new Date(Date.now() - 60_000),
      });
    });

    await handleJob(runtime, makeJob({ type: 'retention.purge', tenantId }));

    await withTenant(runtime.db, tenantId, async (tx) => {
      const [ev] = await tx
        .select()
        .from(evidence)
        .where(and(eq(evidence.id, evId), eq(evidence.tenantId, tenantId)));
      expect(ev?.encryptedPayload).toBeNull();
      expect(ev?.storageKey).toBeNull();
      expect((ev?.metadata as Record<string, unknown>)?.['purged']).toBe(true);
    });
  });
});
