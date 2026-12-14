import { serve } from '@hono/node-server';
import { createServer } from './app.ts';

async function main(): Promise<void> {
  const { app, config, setupLink } = await createServer();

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
    }),
  );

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
