import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyWebhookSignature } from '@openkyc/core';
import {
  getOrCreateTenantDek,
  organizations,
  webhookDeliveries,
  webhooks,
  withTenant,
  type ClaimedJob,
  type DbRuntime,
} from '@openkyc/db';
import { LocalEncryptedStorageAdapter } from '@openkyc/adapters';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { handleJob, type WorkerDeps } from './handlers.ts';

// Webhook delivery: what the worker signs and sends, where it refuses to send, and what it records.

function makeJob(overrides: Partial<ClaimedJob>): ClaimedJob {
  return {
    id: `job_${randomUUID().slice(0, 8)}`,
    workerId: 'worker_test',
    tenantId: null,
    caseId: null,
    type: 'webhook.deliver',
    payload: {},
    attempts: 1,
    maxAttempts: 3,
    ...overrides,
  };
}

describe('webhook delivery', () => {
  let testDb: TestDatabase;
  let runtime: DbRuntime;
  let deps: WorkerDeps;
  let tenantId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    runtime = testDb.runtime;
    // Deliveries read no files; the storage is never written.
    deps = {
      runtime,
      pipeline: { allowFixtures: true },
      storage: new LocalEncryptedStorageAdapter('/nonexistent'),
    };
    tenantId = `org_whk_${randomUUID().slice(0, 8)}`;
    await runtime.db.insert(organizations).values({
      id: tenantId,
      name: 'Webhook Test Corp',
      slug: `webhook-test-${randomUUID().slice(0, 6)}`,
    });
  });

  afterAll(async () => {
    if (testDb) await testDb.drop();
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
        deps,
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

  it('signs and sends a delivery, and records which attempt of which job it was and how long it took', async () => {
    const whId = `wh_wrk_${randomUUID().slice(0, 8)}`;
    const secret = 'whsec_test_worker_delivery';
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(webhooks).values({
        id: whId,
        tenantId,
        url: 'https://hooks.example.com/kyc',
        encryptedSecret: runtime.crypto.encryptString(dek, tenantId, secret),
        events: ['case.status_changed'],
        active: true,
      });
    });
    // A receiver on this machine, which the operator allows: it answers 200 and keeps what it got.
    const received: Array<{ url: string | undefined; headers: IncomingHttpHeaders; body: string }> = [];
    const receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        received.push({ url: req.url, headers: req.headers, body });
        res.end('received');
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    const { port } = receiver.address() as AddressInfo;
    await runtime.db
      .update(webhooks)
      .set({ url: `http://127.0.0.1:${port}/kyc` })
      .where(and(eq(webhooks.id, whId), eq(webhooks.tenantId, tenantId)));
    process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
    const job = makeJob({
      type: 'webhook.deliver',
      tenantId,
      attempts: 3,
      payload: { webhookId: whId, event: 'webhook.test', body: { id: 'evt_worker', event: 'webhook.test' } },
    });
    try {
      await handleJob(deps, job);
    } finally {
      delete process.env['OUTBOUND_ALLOWED_NETWORKS'];
      await new Promise<void>((resolve) => receiver.close(() => resolve()));
    }

    const [sent] = received;
    expect(sent?.url).toBe('/kyc');
    expect(sent?.headers['x-openkyc-event']).toBe('webhook.test');
    const signature = String(sent?.headers['x-openkyc-signature'] ?? '');
    expect(verifyWebhookSignature(secret, signature, sent?.body ?? '').valid).toBe(true);
    const [delivery] = await runtime.db
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.webhookId, whId), eq(webhookDeliveries.tenantId, tenantId)));
    expect(delivery).toMatchObject({
      status: 'delivered',
      httpStatus: 200,
      attempts: 3,
      jobId: job.id,
      responsePreview: 'received',
    });
    expect(delivery?.durationMs).toBeGreaterThanOrEqual(0);
  });
});
