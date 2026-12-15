import { randomUUID } from 'node:crypto';
import { storageFromEnv } from '@openkyc/adapters';
import { claimNextJob, completeJob, createDb, failJob, runMigrations } from '@openkyc/db';
import { pipelineOptionsFromEnv } from '@openkyc/pipeline';
import { handleJob, type WorkerDeps } from './handlers.ts';
import { beat } from './heartbeat.ts';

export * from './handlers.ts';

async function startWorker(): Promise<void> {
  const runtime = createDb();
  const deps: WorkerDeps = { runtime, pipeline: pipelineOptionsFromEnv(), storage: storageFromEnv() };
  const workerId = `worker_${randomUUID().slice(0, 8)}`;
  const pollMs = Number.parseInt(process.env['WORKER_POLL_MS'] ?? '1000', 10);
  const state = { shuttingDown: false };

  await runMigrations(runtime.pool);
  console.info(JSON.stringify({ event: 'worker.started', workerId, pollMs }));

  const shutdown = () => {
    state.shuttingDown = true;
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  while (!state.shuttingDown) {
    try {
      const job = await claimNextJob(runtime.db, workerId);
      beat();
      if (!job) {
        await new Promise((resolve) => setTimeout(resolve, pollMs));
        continue;
      }
      try {
        await handleJob(deps, job);
        await completeJob(runtime.db, job.id);
        beat();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unknown worker error';
        await failJob(runtime.db, job, msg);
        console.error(
          JSON.stringify({ event: 'worker.job_failed', jobId: job.id, type: job.type, error: msg }),
        );
      }
    } catch (loopErr) {
      const msg = loopErr instanceof Error ? loopErr.message : 'Worker poll error';
      console.error(JSON.stringify({ event: 'worker.poll_error', error: msg }));
      await new Promise((resolve) => setTimeout(resolve, Math.max(2000, pollMs)));
    }
  }

  await runtime.close();
  console.info(JSON.stringify({ event: 'worker.stopped', workerId }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
