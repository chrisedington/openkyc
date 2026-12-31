import { randomUUID } from 'node:crypto';
import { storageFromEnv } from '@openkyc/adapters';
import {
  claimNextJob,
  completeJob,
  createDb,
  failJob,
  JOB_LEASE_RENEW_MS,
  releaseStalledJobs,
  renewJobLease,
  runMigrations,
} from '@openkyc/db';
import {
  enqueueDueRetentionPurges,
  pipelineOptionsFromEnv,
  pruneFinishedJobs,
  pruneWebhookDeliveries,
} from '@openkyc/pipeline';
import { stopMrzReader } from '@openkyc/vision';
import { handleJob, type WorkerDeps } from './handlers.ts';
import { beat } from './heartbeat.ts';

export * from './handlers.ts';

/** A whole number of milliseconds from the environment. A typo stops the worker rather than a timer. */
function millisecondsFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a whole number of milliseconds, not "${raw}".`);
  }
  return value;
}

/** How often the worker looks for jobs a stopped worker left running. */
const RELEASE_EVERY_MS = 60_000;

/** Runs jobs until SIGINT or SIGTERM. Exported so the e2e server can run one beside the API. */
export async function startWorker(): Promise<void> {
  const runtime = createDb();
  const deps: WorkerDeps = { runtime, pipeline: pipelineOptionsFromEnv(), storage: storageFromEnv() };
  const workerId = `worker_${randomUUID().slice(0, 8)}`;
  const pollMs = millisecondsFromEnv('WORKER_POLL_MS', 1000);
  const sweepMs = millisecondsFromEnv('RETENTION_SWEEP_MS', 3_600_000);
  const state = { shuttingDown: false, nextSweepAt: 0, nextReleaseAt: 0 };

  await runMigrations(runtime.pool);
  console.info(JSON.stringify({ event: 'worker.started', workerId, pollMs, sweepMs }));

  const shutdown = () => {
    state.shuttingDown = true;
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  while (!state.shuttingDown) {
    try {
      // Files past their retention date are deleted without anyone asking. The time moves on before
      // the sweep runs, so a failing sweep waits for the next one rather than retrying every poll.
      if (Date.now() >= state.nextSweepAt) {
        state.nextSweepAt = Date.now() + sweepMs;
        const workspaces = await enqueueDueRetentionPurges(runtime);
        if (workspaces > 0) console.info(JSON.stringify({ event: 'retention.purges_queued', workspaces }));
        const deliveries = await pruneWebhookDeliveries(runtime);
        if (deliveries > 0) console.info(JSON.stringify({ event: 'webhook.deliveries_pruned', deliveries }));
        // After the deliveries: a job goes once the log has no attempt of it left.
        const finished = await pruneFinishedJobs(runtime);
        if (finished > 0) console.info(JSON.stringify({ event: 'jobs.pruned', jobs: finished }));
      }
      if (Date.now() >= state.nextReleaseAt) {
        state.nextReleaseAt = Date.now() + RELEASE_EVERY_MS;
        const released = await releaseStalledJobs(runtime.db);
        if (released.requeued + released.failed > 0) {
          console.warn(JSON.stringify({ event: 'jobs.stalled_released', ...released }));
        }
      }
      if (state.shuttingDown) break;
      const job = await claimNextJob(runtime.db, workerId);
      beat();
      if (!job) {
        await new Promise((resolve) => setTimeout(resolve, pollMs));
        continue;
      }
      // The lease says this worker is still on the job. Should the worker stop, the lease lapses and
      // another worker runs the job again.
      const lease = setInterval(() => {
        renewJobLease(runtime.db, job).catch(() => undefined);
      }, JOB_LEASE_RENEW_MS);
      let settled: boolean;
      try {
        await handleJob(deps, job);
        settled = await completeJob(runtime.db, job);
        beat();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown worker error';
        settled = (await failJob(runtime.db, job, msg)) !== null;
        console.error(
          JSON.stringify({ event: 'worker.job_failed', jobId: job.id, type: job.type, error: msg }),
        );
      } finally {
        clearInterval(lease);
      }
      if (!settled) {
        // The lease lapsed while the job ran, and the job was released to run again.
        console.warn(JSON.stringify({ event: 'worker.lease_lost', jobId: job.id, type: job.type }));
      }
    } catch (loopErr) {
      const msg = loopErr instanceof Error ? loopErr.message : 'Worker poll error';
      console.error(JSON.stringify({ event: 'worker.poll_error', error: msg }));
      await new Promise((resolve) => setTimeout(resolve, Math.max(2000, pollMs)));
    }
  }

  // The passport reader keeps its OCR thread alive between jobs.
  try {
    await Promise.all([stopMrzReader(), runtime.close()]);
  } finally {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
  }
  console.info(JSON.stringify({ event: 'worker.stopped', workerId }));
}

// Early Node 24 releases expose the filename but do not set import.meta.main.
if (import.meta.main ?? import.meta.filename === process.argv[1]) {
  startWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
