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

interface Received {
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

// A receiver on this machine, which the operator allows for the length of `during`. It keeps what it
// got and answers with the status `respond` gives, after whatever `respond` does.
async function startReceiver(respond: () => Promise<number>) {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      received.push({ url: req.url, headers: req.headers, body });
      void respond().then((status) => {
        res.statusCode = status;
        res.end('received');
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/kyc`,
    received,
    async during<T>(fn: () => Promise<T>): Promise<T> {
      process.env['OUTBOUND_ALLOWED_NETWORKS'] = '127.0.0.0/8';
      try {
        return await fn();
      } finally {
        delete process.env['OUTBOUND_ALLOWED_NETWORKS'];
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  };
}

async function pointAt(runtime: DbRuntime, tenantId: string, webhookId: string, url: string) {
  await runtime.db
    .update(webhooks)
    .set({ url })
    .where(and(eq(webhooks.id, webhookId), eq(webhooks.tenantId, tenantId)));
}

async function countOpenTransactions(runtime: DbRuntime): Promise<number> {
  const { rows } = await runtime.pool.query<{ n: number }>(
    `select count(*)::int as n from pg_stat_activity
      where datname = current_database() and state like 'idle in transaction%'`,
  );
  return rows[0]?.n ?? -1;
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
    // While the receiver holds the request it counts this database's open transactions: there must be none.
    const openDuringCall: number[] = [];
    const receiver = await startReceiver(async () => {
      openDuringCall.push(await countOpenTransactions(runtime));
      return 200;
    });
    await pointAt(runtime, tenantId, whId, receiver.url);
    const job = makeJob({
      type: 'webhook.deliver',
      tenantId,
      attempts: 3,
      payload: { webhookId: whId, event: 'webhook.test', body: { id: 'evt_worker', event: 'webhook.test' } },
    });
    await receiver.during(() => handleJob(deps, job));
    const received = receiver.received;

    const [sent] = received;
    expect(openDuringCall).toEqual([0]);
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

  it('records nothing and does not retry when the endpoint is removed while the call is out', async () => {
    const whId = `wh_wrk_${randomUUID().slice(0, 8)}`;
    await withTenant(runtime.db, tenantId, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
      await tx.insert(webhooks).values({
        id: whId,
        tenantId,
        url: 'https://hooks.example.com/kyc',
        encryptedSecret: runtime.crypto.encryptString(dek, tenantId, 'whsec_test_removed'),
        events: ['case.status_changed'],
        active: true,
      });
    });
    // The receiver fails the call, after the endpoint is deleted: a failure that would otherwise retry.
    const receiver = await startReceiver(async () => {
      await runtime.db.delete(webhooks).where(and(eq(webhooks.id, whId), eq(webhooks.tenantId, tenantId)));
      return 500;
    });
    await pointAt(runtime, tenantId, whId, receiver.url);
    const job = makeJob({
      tenantId,
      payload: { webhookId: whId, event: 'webhook.test', body: { id: 'evt_gone' } },
    });

    await expect(receiver.during(() => handleJob(deps, job))).resolves.toBeUndefined();
    expect(receiver.received).toHaveLength(1);
    const deliveries = await runtime.db
      .select()
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.webhookId, whId), eq(webhookDeliveries.tenantId, tenantId)));
    expect(deliveries).toEqual([]);
  });
});
