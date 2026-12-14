import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { OpenKycDb, TenantTx } from './client.ts';
import { jobs } from './schema-ops.ts';

export type JobType =
  | 'case.investigate'
  | 'timer.applicant_timeout'
  | 'timer.investigation_timeout'
  | 'timer.review_sla'
  | 'timer.claim_lease'
  | 'timer.second_approval_sla'
  | 'webhook.deliver'
  | 'sanctions.sync'
  | 'retention.purge'
  | 'monitoring.rescreen';

export interface EnqueueJobInput {
  type: JobType;
  tenantId?: string | null;
  caseId?: string | null;
  idempotencyKey?: string | null;
  payload?: Record<string, unknown>;
  runAt?: Date;
  maxAttempts?: number;
}

export async function enqueueJob(dbOrTx: OpenKycDb | TenantTx, input: EnqueueJobInput): Promise<string> {
  if (input.idempotencyKey) {
    const existing = await dbOrTx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.idempotencyKey, input.idempotencyKey), inArray(jobs.status, ['queued', 'running'])))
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
    runAt: input.runAt ?? new Date(),
    maxAttempts: input.maxAttempts ?? 5,
  });
  return id;
}

export async function cancelCaseTimers(dbOrTx: OpenKycDb | TenantTx, caseId: string): Promise<void> {
  const timerTypes: JobType[] = [
    'timer.applicant_timeout',
    'timer.investigation_timeout',
    'timer.review_sla',
    'timer.claim_lease',
    'timer.second_approval_sla',
  ];
  await dbOrTx
    .update(jobs)
    .set({ status: 'cancelled', completedAt: new Date() })
    .where(and(eq(jobs.caseId, caseId), inArray(jobs.type, timerTypes), eq(jobs.status, 'queued')));
}

export interface ClaimedJob {
  id: string;
  tenantId: string | null;
  caseId: string | null;
  type: JobType;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
}

export async function claimNextJob(db: OpenKycDb, workerId: string): Promise<ClaimedJob | null> {
  const result = await db.execute(sql`
    WITH next_job AS (
      SELECT id
      FROM jobs
      WHERE status = 'queued'
        AND run_at <= NOW()
      ORDER BY run_at ASC, created_at ASC
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    UPDATE jobs
    SET status = 'running',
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
    tenantId: row.tenant_id,
    caseId: row.case_id,
    type: row.type as JobType,
    payload: row.payload ?? {},
    attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts),
  };
}

export async function completeJob(db: OpenKycDb, jobId: string): Promise<void> {
  await db
    .update(jobs)
    .set({ status: 'completed', completedAt: new Date(), lastError: null })
    .where(eq(jobs.id, jobId));
}

export async function failJob(
  db: OpenKycDb,
  job: Pick<ClaimedJob, 'id' | 'attempts' | 'maxAttempts'>,
  errorMessage: string,
): Promise<void> {
  const retryable = job.attempts < job.maxAttempts;
  const backoffSec = Math.min(3600, Math.pow(2, job.attempts) * 10);
  const nextRunAt = new Date(Date.now() + backoffSec * 1000);

  await db
    .update(jobs)
    .set({
      status: retryable ? 'queued' : 'failed',
      runAt: retryable ? nextRunAt : undefined,
      lastError: errorMessage.slice(0, 1000),
      completedAt: retryable ? null : new Date(),
    })
    .where(eq(jobs.id, job.id));
}
