import { randomUUID } from 'node:crypto';
import { and, eq, gt, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import type { OpenKycDb, TenantTx } from './client.ts';
import {
  FINISHED_JOB_STATUSES,
  JOB_LEASE_MS,
  JOB_LEASE_RENEW_MS,
  jobMove,
  type JobStatus,
} from './job-lifecycle.ts';
import { jobs } from './schema-ops.ts';

export type JobType =
  | 'case.investigate'
  | 'timer.applicant_timeout'
  | 'timer.investigation_timeout'
  | 'timer.review_sla'
  | 'timer.claim_lease'
  | 'timer.second_approval_sla'
  | 'webhook.deliver'
  | 'retention.purge';

export interface EnqueueJobInput {
  type: JobType;
  tenantId?: string | null;
  caseId?: string | null;
  idempotencyKey?: string | null;
  payload?: Record<string, unknown>;
  runAt?: Date;
  maxAttempts?: number;
}

/** A job that will still run, or is running: enqueueing it again under its key is a no-op. */
const IN_FLIGHT: JobStatus[] = ['queued', 'running'];

/**
 * The queue keeps time by the database's clock, which it claims by (`run_at <= NOW()`). A due time or
 * lease from a server whose clock ran ahead would leave a job waiting until the database caught up.
 */
const dbNow = sql`now()`;
const dbNowPlus = (ms: number): SQL => sql`now() + make_interval(secs => ${ms / 1000})`;

export async function enqueueJob(dbOrTx: OpenKycDb | TenantTx, input: EnqueueJobInput): Promise<string> {
  if (input.idempotencyKey) {
    const existing = await dbOrTx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.idempotencyKey, input.idempotencyKey), inArray(jobs.status, IN_FLIGHT)))
      .limit(1);
    if (existing[0]) {
      return existing[0].id;
    }
  }

  const id = `job_${randomUUID()}`;
  await dbOrTx.insert(jobs).values({
    id,
    type: input.type,
    tenantId: input.tenantId ?? null,
    caseId: input.caseId ?? null,
    idempotencyKey: input.idempotencyKey ?? null,
    payload: input.payload ?? {},
    status: 'queued',
    // A transaction may have waited for the case lock. Order jobs by the actual insert,
    // after that wait, so an older round cannot supersede its replacement.
    createdAt: sql`statement_timestamp()`,
    runAt: input.runAt ?? dbNow,
    maxAttempts: input.maxAttempts ?? 5,
  });
  return id;
}

/**
 * Whether a case's checks were asked for again after this investigation job was queued. A run that
 * started first, such as one still going when its case timed out, must not save its results over
 * the newer run's (decision 0041).
 */
export async function investigationSuperseded(
  tx: TenantTx,
  tenantId: string,
  caseId: string,
  jobId: string,
): Promise<boolean> {
  // Compared in the database: a time read back into JavaScript loses its microseconds.
  const [newer] = await tx
    .select({ id: jobs.id })
    .from(jobs)
    .where(
      and(
        eq(jobs.tenantId, tenantId),
        eq(jobs.caseId, caseId),
        eq(jobs.type, 'case.investigate'),
        ne(jobs.id, jobId),
        gt(
          jobs.createdAt,
          sql`(select ${jobs.createdAt} from ${jobs} where ${jobs.id} = ${jobId} and ${jobs.tenantId} = ${tenantId})`,
        ),
      ),
    )
    .limit(1);
  return newer !== undefined;
}

export async function cancelCaseTimers(dbOrTx: OpenKycDb | TenantTx, caseId: string): Promise<void> {
  const timerTypes: JobType[] = [
    'timer.applicant_timeout',
    'timer.investigation_timeout',
    'timer.review_sla',
    'timer.claim_lease',
    'timer.second_approval_sla',
  ];
  const cancel = jobMove('cancel');
  await dbOrTx
    .update(jobs)
    .set({ status: cancel.to, completedAt: dbNow })
    .where(
      and(eq(jobs.caseId, caseId), inArray(jobs.type, timerTypes), inArray(jobs.status, [...cancel.from])),
    );
}

/**
 * Deletes jobs that finished before the given time, a batch at a time, so a long backlog is not one
 * statement holding the table. Returns how many went.
 */
export async function deleteFinishedJobs(
  db: OpenKycDb,
  finishedBefore: Date,
  batchSize = 5_000,
): Promise<number> {
  let removed = 0;
  for (;;) {
    const batch = await db
      .delete(jobs)
      .where(
        inArray(
          jobs.id,
          db
            .select({ id: jobs.id })
            .from(jobs)
            .where(
              and(inArray(jobs.status, [...FINISHED_JOB_STATUSES]), lt(jobs.completedAt, finishedBefore)),
            )
            .limit(batchSize),
        ),
      )
      .returning({ id: jobs.id });
    removed += batch.length;
    if (batch.length < batchSize) return removed;
  }
}

/** A job a worker holds. Only that worker can finish it, and only while it renews the lease. */
export interface ClaimedJob {
  id: string;
  workerId: string;
  tenantId: string | null;
  caseId: string | null;
  type: JobType;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
}

/** An inline worker may claim only the investigation its own request queued. */
export async function claimNextJob(
  db: OpenKycDb,
  workerId: string,
  investigation?: { id: string; tenantId: string; caseId: string },
): Promise<ClaimedJob | null> {
  const claim = jobMove('claim');
  const result = await db.execute(sql`
    WITH next_job AS (
      SELECT id
      FROM jobs
      WHERE status IN ${claim.from}
        AND run_at <= NOW()
        ${
          investigation
            ? sql`AND id = ${investigation.id} AND type = 'case.investigate'
          AND tenant_id = ${investigation.tenantId} AND case_id = ${investigation.caseId}`
            : sql``
        }
      ORDER BY run_at ASC, created_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE jobs
    SET status = ${claim.to},
        locked_at = NOW(),
        locked_by = ${workerId},
        attempts = attempts + 1
    FROM next_job
    WHERE jobs.id = next_job.id
    RETURNING jobs.id, jobs.tenant_id, jobs.case_id, jobs.type, jobs.payload, jobs.attempts, jobs.max_attempts
  `);

  const row = result.rows[0] as
    | {
        id: string;
        tenant_id: string | null;
        case_id: string | null;
        type: string;
        payload: Record<string, unknown>;
        attempts: number;
        max_attempts: number;
      }
    | undefined;

  if (!row) return null;
  return {
    id: row.id,
    workerId,
    tenantId: row.tenant_id,
    caseId: row.case_id,
    type: row.type as JobType,
    payload: row.payload ?? {},
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
  };
}

/** Both workers renew the same lease. A stopped worker's unfinished job is released for retry. */
export async function runClaimedJob(
  db: OpenKycDb,
  job: ClaimedJob,
  work: () => Promise<unknown>,
): Promise<boolean> {
  const lease = setInterval(() => {
    renewJobLease(db, job).catch(() => undefined);
  }, JOB_LEASE_RENEW_MS);
  try {
    await work();
    return await completeJob(db, job);
  } finally {
    clearInterval(lease);
  }
}

/** Only the worker that holds the job, and only from a status the move starts from. */
const heldBy = (job: Pick<ClaimedJob, 'id' | 'workerId'>, from: readonly JobStatus[]) =>
  and(eq(jobs.id, job.id), eq(jobs.lockedBy, job.workerId), inArray(jobs.status, [...from]));

/** Marks a job done. False when the worker no longer held it: its lease lapsed and the job moved on. */
export async function completeJob(db: OpenKycDb, job: Pick<ClaimedJob, 'id' | 'workerId'>): Promise<boolean> {
  const succeed = jobMove('succeed');
  const done = await db
    .update(jobs)
    .set({ status: succeed.to, completedAt: dbNow, lastError: null })
    .where(heldBy(job, succeed.from))
    .returning({ id: jobs.id });
  return done.length > 0;
}

type FailingJob = Pick<ClaimedJob, 'id' | 'workerId' | 'attempts' | 'maxAttempts'>;

async function settleFailure(
  db: OpenKycDb,
  job: FailingJob,
  errorMessage: string,
  move: 'error' | 'stall',
  lapsedBefore?: SQL,
): Promise<JobStatus | null> {
  const retry = job.attempts < job.maxAttempts;
  const { from, to } = jobMove(move, retry);
  const backoffSec = Math.min(3600, Math.pow(2, job.attempts) * 10);
  const moved = await db
    .update(jobs)
    .set({
      status: to,
      runAt: retry ? dbNowPlus(backoffSec * 1000) : undefined,
      lastError: errorMessage.slice(0, 1000),
      completedAt: retry ? null : dbNow,
    })
    .where(and(heldBy(job, from), lapsedBefore ? lt(jobs.lockedAt, lapsedBefore) : undefined))
    .returning({ id: jobs.id });
  return moved.length > 0 ? to : null;
}

/**
 * Records a handler's error: the job waits and runs again while attempts remain, or fails. Returns
 * where it went, or null when the worker no longer held it.
 */
export const failJob = (db: OpenKycDb, job: FailingJob, errorMessage: string) =>
  settleFailure(db, job, errorMessage, 'error');

/** Tells the queue the worker is still on the job, so it is not released to another. */
export async function renewJobLease(
  db: OpenKycDb,
  job: Pick<ClaimedJob, 'id' | 'workerId'>,
): Promise<boolean> {
  const renewed = await db
    .update(jobs)
    .set({ lockedAt: dbNow })
    .where(heldBy(job, ['running']))
    .returning({ id: jobs.id });
  return renewed.length > 0;
}

/** What a released job keeps in place of a handler's error. */
export const STALLED_JOB_ERROR = 'The worker stopped before this job finished.';

/**
 * Releases jobs whose worker stopped renewing the lease (killed, crashed or cut off from the
 * database) the way an error would: back to the queue after a delay while attempts remain, or failed.
 * A job that takes its worker down every time therefore ends, rather than holding its idempotency key
 * for good.
 */
export async function releaseStalledJobs(db: OpenKycDb): Promise<{ requeued: number; failed: number }> {
  const lapsedBefore = dbNowPlus(-JOB_LEASE_MS);
  const stalled = await db
    .select({ id: jobs.id, workerId: jobs.lockedBy, attempts: jobs.attempts, maxAttempts: jobs.maxAttempts })
    .from(jobs)
    .where(and(inArray(jobs.status, [...jobMove('stall').from]), lt(jobs.lockedAt, lapsedBefore)))
    .limit(100);
  const released = { requeued: 0, failed: 0 };
  for (const { workerId, ...job } of stalled) {
    if (!workerId) continue;
    const to = await settleFailure(db, { ...job, workerId }, STALLED_JOB_ERROR, 'stall', lapsedBefore);
    if (to === 'queued') released.requeued++;
    if (to === 'failed') released.failed++;
  }
  return released;
}
