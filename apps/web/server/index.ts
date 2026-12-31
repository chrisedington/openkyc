import { serve } from '@hono/node-server';
import { sharedIpLocator } from '@openkyc/adapters';
import { stopMrzReader } from '@openkyc/vision';
import { createServer } from './app.ts';

async function main(): Promise<void> {
  const { app, config, runtime, setupLink } = await createServer();
  // Read now, so the first applicant does not wait for the databases to load.
  const ipLocation = sharedIpLocator().open();

  // A disconnected client can leave an upload handler running without an open connection.
  const pending = new Set<Promise<Response>>();
  const fetch: typeof app.fetch = async (...args) => {
    const response = Promise.resolve(app.fetch(...args));
    pending.add(response);
    try {
      return await response;
    } finally {
      pending.delete(response);
    }
  };
  const options = { port: config.port, fetch };
  const bunRuntime = (
    globalThis as {
      Bun?: {
        serve: (opts: typeof options & { idleTimeout: number }) => { stop(): Promise<void> };
      };
    }
  ).Bun;
  // Bun's default would close a quiet request during a second registry lookup.
  const server = bunRuntime ? bunRuntime.serve({ ...options, idleTimeout: 30 }) : serve(options);

  console.info(
    JSON.stringify({
      event: 'server.started',
      port: config.port,
      deploymentMode: config.deploymentMode,
      appEnv: config.appEnv,
      runtime: bunRuntime ? 'bun' : 'node',
      ipLocation: ipLocation ?? 'not installed',
    }),
  );

  if (!ipLocation) {
    console.warn(
      '\nNo IP location database is installed, so case pages cannot say where applicants connected from.\nRun `pnpm ip-data:fetch` and restart. The Docker image includes it.\n',
    );
  }

  if (config.appEnv === 'production' && !config.appUrl.startsWith('https://')) {
    console.warn(
      `\nAPP_URL is ${config.appUrl}. Links in emails and webhooks will point there, which only works on this machine.\nSet APP_URL to the public https:// address before inviting anyone.\n`,
    );
  }

  if (setupLink) {
    console.info(`\nOpenKYC is unclaimed. Claim the first owner account:\n  ${setupLink}\n`);
  }

  // Let active requests finish while the database is still available.
  let shutdown!: () => void;
  await new Promise<void>((resolve) => {
    shutdown = resolve;
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
  if ('stop' in server) await server.stop();
  else await server[Symbol.asyncDispose]();
  await Promise.allSettled(pending);
  await Promise.all([stopMrzReader(), runtime.close()]);
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  // Bun can remain alive after serving uploads. An embedded server shares its process with the worker.
  if (import.meta.main) process.exit(0);
}

main().catch((err) => {
  console.error('server: failed to start or stop', err);
  process.exit(1);
});
