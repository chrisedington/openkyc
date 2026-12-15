/**
 * A job's lifecycle. Every change to a job's status takes one of these moves, and every write in
 * jobs.ts guards on the statuses its move starts from.
 *
 *   queued ──claim──▶ running ──succeed──▶ completed
 *     ▲                  │
 *     └─ attempts left ──┤ error: the handler threw
 *                        │ stall: the worker stopped renewing its lease
 *        none left ──────┴──▶ failed
 *   queued ──cancel──▶ cancelled   (a timer whose case moved on first)
 *
 * `running` is the only state a worker can strand. Its exit when the worker is gone is the lease.
 */
export const JOB_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
/** The statuses no move leaves: nothing runs the job again. */
export const FINISHED_JOB_STATUSES = [
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly JobStatus[];
export type JobMove = 'claim' | 'succeed' | 'error' | 'stall' | 'cancel';

const retryOrFail = (attemptsLeft: boolean): JobStatus => (attemptsLeft ? 'queued' : 'failed');

const MOVES: Record<JobMove, { from: readonly JobStatus[]; to: (attemptsLeft: boolean) => JobStatus }> = {
  claim: { from: ['queued'], to: () => 'running' },
  succeed: { from: ['running'], to: () => 'completed' },
  error: { from: ['running'], to: retryOrFail },
  stall: { from: ['running'], to: retryOrFail },
  cancel: { from: ['queued'], to: () => 'cancelled' },
};

/** Where a move takes a job, and the statuses it may start from. A failure retries while attempts remain. */
export function jobMove(move: JobMove, attemptsLeft = false): { from: readonly JobStatus[]; to: JobStatus } {
  const { from, to } = MOVES[move];
  return { from, to: to(attemptsLeft) };
}

/** How long a running job's worker may go without renewing its lease before the job is released. */
export const JOB_LEASE_MS = 5 * 60_000;
/** How often a worker renews the lease on the job it is running. */
export const JOB_LEASE_RENEW_MS = 30_000;
