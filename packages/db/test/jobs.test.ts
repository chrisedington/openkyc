import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimNextJob,
  completeJob,
  deleteFinishedJobs,
  enqueueJob,
  failJob,
  FINISHED_JOB_STATUSES,
  JOB_LEASE_MS,
  JOB_STATUSES,
  jobMove,
  releaseStalledJobs,
  renewJobLease,
  STALLED_JOB_ERROR,
  type ClaimedJob,
  type DbRuntime,
  type JobMove,
} from '../src/index.ts';
import * as schema from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

describe('the job lifecycle', () => {
  it('allows each move only from where it starts, and retries a failure while attempts remain', () => {
    const allowed: Record<JobMove, string> = {
      claim: 'queued',
      succeed: 'running',
      error: 'running',
      stall: 'running',
      cancel: 'queued',
    };
    for (const [move, from] of Object.entries(allowed) as [JobMove, string][]) {
      expect(jobMove(move).from).toEqual([from]);
    }
    expect(jobMove('claim').to).toBe('running');
    expect(jobMove('succeed').to).toBe('completed');
    expect(jobMove('cancel').to).toBe('cancelled');
    for (const move of ['error', 'stall'] as const) {
      expect(jobMove(move, true).to).toBe('queued');
      expect(jobMove(move, false).to).toBe('failed');
    }
  });

  it('leaves no status without a way out except the final ones', () => {
    const exits = new Set(
      (['claim', 'succeed', 'error', 'stall', 'cancel'] as const).flatMap((m) => jobMove(m).from),
    );
    expect(JOB_STATUSES.filter((s) => !exits.has(s))).toEqual([...FINISHED_JOB_STATUSES]);
  });
});

describe('finished jobs', () => {
  let testDb: TestDatabase;
  let runtime: DbRuntime;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    runtime = testDb.runtime;
  });
  afterAll(async () => {
    await testDb?.drop();
  });

  it('go once they finished before the cutoff, in batches, and a job still to run stays', async () => {
    const day = 86_400_000;
    const cutoff = new Date(Date.now() - 30 * day);
    const make = async (status: (typeof JOB_STATUSES)[number], finishedDaysAgo: number | null) => {
      const id = await enqueueJob(runtime.db, { type: 'webhook.deliver', tenantId: 'ten_a' });
      await runtime.db
        .update(schema.jobs)
        .set({
          status,
          completedAt: finishedDaysAgo === null ? null : new Date(Date.now() - finishedDaysAgo * day),
        })
        .where(eq(schema.jobs.id, id));
      return id;
    };
    const old = [await make('completed', 31), await make('failed', 40), await make('cancelled', 90)];
    const kept = [
      await make('completed', 29),
      await make('failed', 1),
      await make('queued', null),
      // A job a worker holds is never finished, whatever its row says about an earlier run.
      await make('running', 60),
    ];

    expect(await deleteFinishedJobs(runtime.db, cutoff, 2)).toBe(old.length);
    const left = await runtime.db.select({ id: schema.jobs.id }).from(schema.jobs);
    expect(left.map((r) => r.id).toSorted()).toEqual(kept.toSorted());
    expect(await deleteFinishedJobs(runtime.db, cutoff, 2)).toBe(0);
  });
});

describe('a job whose worker stopped', () => {
  let testDb: TestDatabase;
  let runtime: DbRuntime;
  const jobOf = async (id: string) =>
    (await runtime.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0];
  /** As if the worker last renewed the lease this long ago, by the database's clock. */
  const lastRenewed = (id: string, msAgo: number) =>
    runtime.db
      .update(schema.jobs)
      .set({ lockedAt: sql`now() - make_interval(secs => ${msAgo / 1000})` })
      .where(eq(schema.jobs.id, id));
  const dueNow = (id: string) =>
    runtime.db
      .update(schema.jobs)
      .set({ runAt: sql`now()` })
      .where(eq(schema.jobs.id, id));
  const claim = async (workerId: string): Promise<ClaimedJob> => {
    const job = await claimNextJob(runtime.db, workerId);
    if (!job) throw new Error('Nothing to claim.');
    return job;
  };

  beforeAll(async () => {
    testDb = await createTestDatabase();
    runtime = testDb.runtime;
  });
  afterAll(async () => {
    await testDb?.drop();
  });
  beforeEach(async () => {
    await runtime.db.execute(sql`DELETE FROM jobs`);
  });

  it('lets the web process and worker claim an investigation only once, in the right workspace', async () => {
    const tenantId = 'org_fixture';
    const caseId = 'case_fixture';
    const id = await enqueueJob(runtime.db, { type: 'case.investigate', tenantId, caseId });
    const target = { id, tenantId, caseId };
    expect(await claimNextJob(runtime.db, 'inline', { ...target, tenantId: 'other' })).toBeNull();
    expect(await claimNextJob(runtime.db, 'inline', { ...target, caseId: 'other' })).toBeNull();
    expect(await claimNextJob(runtime.db, 'inline', { ...target, id: 'other' })).toBeNull();
    const jobs = await Promise.all([
      claimNextJob(runtime.db, 'inline', target),
      claimNextJob(runtime.db, 'worker'),
    ]);
    expect(jobs.filter(Boolean)).toMatchObject([{ id, attempts: 1 }]);
    expect(await claimNextJob(runtime.db, 'inline', target)).toBeNull();
  });

  it('runs again once the lease lapses, and the stopped worker can no longer finish it', async () => {
    const id = await enqueueJob(runtime.db, { type: 'webhook.deliver', tenantId: 'ten_a', maxAttempts: 3 });
    const first = await claim('worker_gone');
    expect(first.id).toBe(id);

    await lastRenewed(id, JOB_LEASE_MS - 10_000);
    expect(await releaseStalledJobs(runtime.db)).toEqual({ requeued: 0, failed: 0 });
    expect((await jobOf(id))?.status).toBe('running');

    await lastRenewed(id, JOB_LEASE_MS + 10_000);
    expect(await releaseStalledJobs(runtime.db)).toEqual({ requeued: 1, failed: 0 });
    const released = await jobOf(id);
    expect(released).toMatchObject({ status: 'queued', attempts: 1, lastError: STALLED_JOB_ERROR });
    expect(released?.runAt.getTime()).toBeGreaterThan(Date.now());

    await dueNow(id);
    const second = await claim('worker_new');
    expect(second).toMatchObject({ id, attempts: 2 });
    // The first worker, should it come back, finds the job is not its own any more.
    expect(await completeJob(runtime.db, first)).toBe(false);
    expect(await failJob(runtime.db, first, 'late')).toBeNull();
    expect(await renewJobLease(runtime.db, first)).toBe(false);
    expect((await jobOf(id))?.lockedBy).toBe('worker_new');
    expect(await completeJob(runtime.db, second)).toBe(true);
    expect((await jobOf(id))?.status).toBe('completed');
  });

  it("keeps time by the database's clock, whatever the server's says", async () => {
    const real = Date.now();
    const serverClock = (offsetMs: number) => vi.setSystemTime(real + offsetMs);
    const hour = 60 * 60_000;
    vi.useFakeTimers({ toFake: ['Date'], now: real });
    try {
      // A server clock ahead of the database would leave a new job waiting until it caught up.
      serverClock(hour);
      const id = await enqueueJob(runtime.db, { type: 'webhook.deliver', tenantId: 'ten_a' });
      const job = await claim('worker_ahead');
      expect(job.id).toBe(id);
      // One behind by more than the lease would release a job its worker had just renewed.
      serverClock(-JOB_LEASE_MS - 60_000);
      expect(await renewJobLease(runtime.db, job)).toBe(true);
      expect(await releaseStalledJobs(runtime.db)).toEqual({ requeued: 0, failed: 0 });
      // One ahead would add its lead to a retry's delay.
      serverClock(hour);
      expect(await failJob(runtime.db, job, 'try again')).toBe('queued');
      const { rows } = await runtime.db.execute(
        sql`SELECT run_at <= now() + interval '1 minute' AS on_time FROM jobs WHERE id = ${id}`,
      );
      expect(rows).toEqual([{ on_time: true }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a long job its worker is still renewing', async () => {
    const id = await enqueueJob(runtime.db, {
      type: 'case.investigate',
      tenantId: 'ten_a',
      caseId: 'case_1',
    });
    const job = await claim('worker_busy');
    await lastRenewed(id, JOB_LEASE_MS + 60_000);
    expect(await renewJobLease(runtime.db, job)).toBe(true);
    expect(await releaseStalledJobs(runtime.db)).toEqual({ requeued: 0, failed: 0 });
    expect(await completeJob(runtime.db, job)).toBe(true);
  });

  it('fails a job that stopped its worker on every attempt, which frees its key', async () => {
    const key = 'retention.purge:ten_a';
    const id = await enqueueJob(runtime.db, {
      type: 'retention.purge',
      tenantId: 'ten_a',
      idempotencyKey: key,
      maxAttempts: 1,
    });
    await claim('worker_gone');
    // While it is stranded, enqueueing under the key finds it and adds nothing.
    expect(
      await enqueueJob(runtime.db, { type: 'retention.purge', tenantId: 'ten_a', idempotencyKey: key }),
    ).toBe(id);

    await lastRenewed(id, JOB_LEASE_MS + 10_000);
    expect(await releaseStalledJobs(runtime.db)).toEqual({ requeued: 0, failed: 1 });
    const failed = await jobOf(id);
    expect(failed).toMatchObject({ status: 'failed', lastError: STALLED_JOB_ERROR });
    expect(failed?.completedAt).not.toBeNull();

    const next = await enqueueJob(runtime.db, {
      type: 'retention.purge',
      tenantId: 'ten_a',
      idempotencyKey: key,
    });
    expect(next).not.toBe(id);
  });

  it('releases a stalled job once, however many workers look', async () => {
    const id = await enqueueJob(runtime.db, {
      type: 'timer.applicant_timeout',
      tenantId: 'ten_a',
      caseId: 'case_2',
    });
    await claim('worker_gone');
    await lastRenewed(id, JOB_LEASE_MS + 10_000);
    const results = await Promise.all([releaseStalledJobs(runtime.db), releaseStalledJobs(runtime.db)]);
    expect(results.reduce((n, r) => n + r.requeued, 0)).toBe(1);
    expect((await jobOf(id))?.attempts).toBe(1);
  });
});
