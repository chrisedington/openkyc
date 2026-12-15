import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_SCOPES, type WebhookSettingsView } from '@openkyc/core';
import { auditEvents, jobs, webhookDeliveries } from '@openkyc/db';
import { pruneFinishedJobs, pruneWebhookDeliveries } from '@openkyc/pipeline';
import { TEST_MEMBER_PASSWORD, createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The webhook delivery log: every event sent to an endpoint, its attempts and where it stands, a
// test event on request, and sending a delivery again. The worker's side, signing and sending, is
// tested in apps/worker; here its attempts are written as it writes them.

let t: TestServer;

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

type Member = { cookie: string };
const call = (who: Member, method: string, path: string, body?: unknown) =>
  t.request(path, withAuth({ cookie: who.cookie }, { method, body }));
const confirm = (who: Member) =>
  call(who, 'POST', '/api/security/confirm', { method: 'password', password: TEST_MEMBER_PASSWORD });
const settingsOf = async (who: Member) =>
  (await (await call(who, 'GET', '/api/v1/webhooks')).json()) as WebhookSettingsView;
const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;
const db = () => t.testDb.runtime.db;

/** An admin past step-up, with one endpoint. */
async function workspaceWithEndpoint(name: string) {
  const { tenantId } = await t.createTenant(name);
  const admin = await t.signInMember(tenantId, 'admin');
  await confirm(admin);
  const created = await call(admin, 'POST', '/api/v1/webhooks', { url: 'https://hooks.example.com/kyc' });
  expect(created.status).toBe(201);
  return { tenantId, admin, webhookId: await idOf(created) };
}

/** What the worker writes for one attempt, and what it does to the job after. */
async function attempt(
  tenantId: string,
  jobId: string,
  outcome: { n: number; httpStatus: number | null; job: 'queued' | 'failed' | 'completed'; retryAt?: Date },
) {
  const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  if (!job) throw new Error('no such job');
  const payload = job.payload as { webhookId: string; event: string; body: Record<string, unknown> };
  const ok = outcome.httpStatus !== null && outcome.httpStatus < 300;
  await db()
    .insert(webhookDeliveries)
    .values({
      id: `whd_${jobId.slice(-8)}_${outcome.n}`,
      tenantId,
      webhookId: payload.webhookId,
      event: payload.event,
      payload: payload.body,
      status: ok ? 'delivered' : 'failed',
      httpStatus: outcome.httpStatus,
      attempts: outcome.n,
      jobId,
      durationMs: 120,
      responsePreview: ok ? 'ok' : 'Internal Server Error',
      deliveredAt: ok ? new Date() : null,
    });
  await db()
    .update(jobs)
    .set({
      status: outcome.job,
      attempts: outcome.n,
      runAt: outcome.retryAt ?? new Date(),
      // As the worker does: a job that is done has the time it finished.
      completedAt: outcome.job === 'queued' ? null : new Date(),
    })
    .where(eq(jobs.id, jobId));
}

describe('webhook delivery log', () => {
  it('shows a case event waiting, then each attempt, then giving up, and sends it again', async () => {
    const { tenantId, admin, webhookId } = await workspaceWithEndpoint('Logged Ltd');
    const key = await t.createApiKey(tenantId, [...API_SCOPES]);
    const opened = (await (
      await t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: key },
          { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Lena Varga' } } },
        ),
      )
    ).json()) as { id: string; referenceCode: string };
    await t.request(
      `/api/v1/cases/${opened.id}/withdraw`,
      withAuth({ apiKey: key }, { method: 'POST', body: { reason: 'Opened by mistake' } }),
    );

    // No worker has run: the event waits in the queue, and the log says so.
    const [waiting] = (await settingsOf(admin)).deliveries;
    expect(waiting).toMatchObject({
      webhookId,
      event: 'case.status_changed',
      referenceCode: opened.referenceCode,
      state: 'waiting',
      attempts: [],
      maxAttempts: 30,
    });
    expect(waiting?.body).toMatchObject({ caseId: opened.id, status: 'withdrawn' });
    const jobId = waiting?.id ?? '';

    const retryAt = new Date(Date.now() + 40_000);
    await attempt(tenantId, jobId, { n: 1, httpStatus: 500, job: 'queued', retryAt });
    const [retrying] = (await settingsOf(admin)).deliveries;
    expect(retrying).toMatchObject({ id: jobId, state: 'retrying', nextAttemptAt: retryAt.toISOString() });
    expect(retrying?.attempts).toMatchObject([{ attempt: 1, ok: false, httpStatus: 500, durationMs: 120 }]);

    // Sending again while the job still retries would send it twice.
    expect((await call(admin, 'POST', `/api/v1/webhooks/deliveries/${jobId}/resend`)).status).toBe(409);

    await attempt(tenantId, jobId, { n: 2, httpStatus: null, job: 'failed' });
    const [gaveUp] = (await settingsOf(admin)).deliveries;
    expect(gaveUp).toMatchObject({ state: 'gave_up', nextAttemptAt: null });
    expect(gaveUp?.attempts.map((a) => a.attempt)).toEqual([2, 1]);

    const resent = await call(admin, 'POST', `/api/v1/webhooks/deliveries/${jobId}/resend`);
    expect(resent.status).toBe(202);
    const resentId = await idOf(resent);
    const [again] = (await settingsOf(admin)).deliveries;
    // The same event, with the same id, so a receiver that got it before drops the repeat.
    expect(again).toMatchObject({ id: resentId, state: 'waiting', eventId: waiting?.eventId });
    // And while that copy is on its way, the original cannot be sent a third time.
    expect((await call(admin, 'POST', `/api/v1/webhooks/deliveries/${jobId}/resend`)).status).toBe(409);
    const audited = await db()
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'webhook.resent')));
    expect(audited[0]?.metadata).toMatchObject({ webhookId, resentFrom: jobId, jobId: resentId });

    await attempt(tenantId, resentId, { n: 1, httpStatus: 200, job: 'completed' });
    expect((await settingsOf(admin)).deliveries[0]).toMatchObject({ id: resentId, state: 'delivered' });
  });

  it('queues a test event that is tried once', async () => {
    const { tenantId, admin, webhookId } = await workspaceWithEndpoint('Tested Ltd');
    const sent = await call(admin, 'POST', `/api/v1/webhooks/${webhookId}/test`);
    expect(sent.status).toBe(202);
    const jobId = await idOf(sent);
    const [test] = (await settingsOf(admin)).deliveries;
    expect(test).toMatchObject({ id: jobId, event: 'webhook.test', state: 'waiting', maxAttempts: 1 });
    expect(Object.keys(test?.body ?? {}).toSorted()).toEqual(['event', 'id', 'occurredAt']);

    await attempt(tenantId, jobId, { n: 1, httpStatus: 404, job: 'failed' });
    expect((await settingsOf(admin)).deliveries[0]).toMatchObject({ state: 'gave_up' });
    expect((await call(admin, 'POST', '/api/v1/webhooks/wh_missing/test')).status).toBe(404);

    // Ten sends a minute per workspace, refused ones included; another workspace is not held up.
    for (let n = 0; n < 8; n++) await call(admin, 'POST', `/api/v1/webhooks/${webhookId}/test`);
    expect((await call(admin, 'POST', `/api/v1/webhooks/${webhookId}/test`)).status).toBe(429);
    const other = await workspaceWithEndpoint('Neighbour Ltd');
    expect((await call(other.admin, 'POST', `/api/v1/webhooks/${other.webhookId}/test`)).status).toBe(202);
  });

  it('shows a first attempt still under way, and every attempt of each of the newest deliveries', async () => {
    const { tenantId, admin, webhookId } = await workspaceWithEndpoint('Outage Ltd');
    // The worker has claimed a test and is sending it: the job is running, nothing is recorded yet.
    const sending = await idOf(await call(admin, 'POST', `/api/v1/webhooks/${webhookId}/test`));
    await db().update(jobs).set({ status: 'running', attempts: 1 }).where(eq(jobs.id, sending));
    expect((await settingsOf(admin)).deliveries[0]).toMatchObject({ id: sending, state: 'waiting' });

    // An endpoint down for a day: eleven events, each tried thirty times.
    const base = Date.now() - 86_400_000;
    for (let event = 0; event < 11; event++) {
      const jobId = `job_outage_${event}`;
      await db()
        .insert(jobs)
        .values({
          id: jobId,
          tenantId,
          type: 'webhook.deliver',
          status: 'failed',
          payload: { webhookId, event: 'case.status_changed', body: { id: `evt_outage_${event}` } },
          attempts: 30,
          maxAttempts: 30,
        });
      await db()
        .insert(webhookDeliveries)
        .values(
          Array.from({ length: 30 }, (_, n) => ({
            id: `whd_outage_${event}_${n + 1}`,
            tenantId,
            webhookId,
            event: 'case.status_changed',
            payload: { id: `evt_outage_${event}` },
            status: 'failed',
            httpStatus: 503,
            attempts: n + 1,
            jobId,
            createdAt: new Date(base + event * 60_000 + n * 1000),
          })),
        );
    }
    const outage = (await settingsOf(admin)).deliveries.filter((d) => d.eventId?.startsWith('evt_outage_'));
    expect(outage).toHaveLength(11);
    expect(outage[0]).toMatchObject({ eventId: 'evt_outage_10', state: 'gave_up' });
    expect(outage.every((d) => d.attempts.length === 30)).toBe(true);
  });

  it('is for admins only, and removing an endpoint needs step-up', async () => {
    const { tenantId, webhookId } = await workspaceWithEndpoint('Guarded Ltd');
    const reviewer = await t.signInMember(tenantId, 'reviewer');
    expect((await call(reviewer, 'GET', '/api/v1/webhooks')).status).toBe(403);
    expect((await call(reviewer, 'POST', `/api/v1/webhooks/${webhookId}/test`)).status).toBe(403);

    const admin = await t.signInMember(tenantId, 'admin');
    expect((await call(admin, 'DELETE', `/api/v1/webhooks/${webhookId}`)).status).toBe(403);
    await confirm(admin);
    expect((await call(admin, 'DELETE', '/api/v1/webhooks/wh_missing')).status).toBe(404);
    expect((await call(admin, 'DELETE', `/api/v1/webhooks/${webhookId}`)).status).toBe(200);
    const deleted = await db()
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'webhook.deleted')));
    expect(deleted.map((d) => d.metadata)).toEqual([{ webhookId }]);
  });

  it('keeps each workspace to its own endpoints and deliveries', async () => {
    const a = await workspaceWithEndpoint('Alpha Hooks');
    const jobA = await idOf(await call(a.admin, 'POST', `/api/v1/webhooks/${a.webhookId}/test`));
    await attempt(a.tenantId, jobA, { n: 1, httpStatus: 500, job: 'failed' });

    const b = await workspaceWithEndpoint('Beta Hooks');
    const seenByB = await settingsOf(b.admin);
    expect(seenByB.webhooks.map((w) => w.id)).toEqual([b.webhookId]);
    expect(seenByB.deliveries).toEqual([]);
    expect((await call(b.admin, 'POST', `/api/v1/webhooks/${a.webhookId}/test`)).status).toBe(404);
    expect((await call(b.admin, 'POST', `/api/v1/webhooks/deliveries/${jobA}/resend`)).status).toBe(404);
    expect((await call(b.admin, 'DELETE', `/api/v1/webhooks/${a.webhookId}`)).status).toBe(404);
    expect((await settingsOf(a.admin)).webhooks).toHaveLength(1);
  });

  it('prunes attempts older than the log shows, and then the job that sent them', async () => {
    const { tenantId, admin, webhookId } = await workspaceWithEndpoint('Pruned Ltd');
    const jobId = await idOf(await call(admin, 'POST', `/api/v1/webhooks/${webhookId}/test`));
    await attempt(tenantId, jobId, { n: 1, httpStatus: 200, job: 'completed' });
    const jobLeft = async () =>
      (await db().select({ id: jobs.id }).from(jobs).where(eq(jobs.id, jobId))).length;
    const now = new Date();
    await pruneWebhookDeliveries(t.testDb.runtime, now);
    await pruneFinishedJobs(t.testDb.runtime, now);
    expect((await settingsOf(admin)).deliveries).toHaveLength(1);
    expect(await jobLeft()).toBe(1);

    const later = new Date(now.getTime() + 31 * 86_400_000);
    await pruneWebhookDeliveries(t.testDb.runtime, later);
    await pruneFinishedJobs(t.testDb.runtime, later);
    expect((await settingsOf(admin)).deliveries).toEqual([]);
    expect(await jobLeft()).toBe(0);
  });
});
