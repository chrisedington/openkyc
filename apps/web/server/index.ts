import { serve } from '@hono/node-server';
import { sharedIpLocator } from '@openkyc/adapters';
import { createServer } from './app.ts';

async function main(): Promise<void> {
  const { app, config, setupLink } = await createServer();
  // Read now, so the first applicant does not wait for the databases to load.
  const ipLocation = sharedIpLocator().open();

  const bunRuntime = (
    globalThis as { Bun?: { serve: (opts: { port: number; fetch: typeof app.fetch }) => void } }
  ).Bun;
  if (bunRuntime) {
    bunRuntime.serve({ port: config.port, fetch: app.fetch });
  } else {
    serve({ fetch: app.fetch, port: config.port });
  }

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
}

main().catch((err) => {
  console.error('server: failed to start', err);
  process.exit(1);
});
