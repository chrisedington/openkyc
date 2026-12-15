// Tests the Docker image as built: the vision self-check with networking off, a boot in production
// mode, then the Playwright suite against the image. The suite runs with APP_ENV=test because the
// KYB journey needs the invented-company registry fixtures, which production never loads.
// Containers are always removed. Build the image first: docker build -t openkyc:local .
// Usage: pnpm test:e2e:image
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resetE2eDatabase } from './reset-database.ts';
import { E2E_DB_URL, E2E_MODEL_STUB_PORT, E2E_SERVER_ENV } from './settings.ts';

const IMAGE = process.env['E2E_IMAGE'] ?? 'openkyc:local';
const PORT = Number(process.env['E2E_IMAGE_PORT'] ?? 3106);
const BASE_URL = `http://localhost:${PORT}`;
const run = randomUUID().slice(0, 8);
const containers: string[] = [];
const volumes: string[] = [];

function docker(args: string[], options: { quiet?: boolean } = {}): string {
  const result = spawnSync('docker', args, { encoding: 'utf8', stdio: options.quiet ? 'pipe' : 'inherit' });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr ?? ''}`);
  return result.stdout ?? '';
}

async function waitForHealth(deadline: number, url = `${BASE_URL}/api/health`): Promise<void> {
  while (Date.now() < deadline) {
    const ok = await fetch(url).then(
      (res) => res.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer as healthy in time.`);
}

/**
 * The stub model server, in a process of its own: the suite below runs synchronously, and would
 * leave one in this process unanswered.
 */
async function startModelStub(): Promise<ChildProcess> {
  const stub = spawn('bun', ['run', 'e2e/start-model-stub.ts'], {
    env: { ...process.env, E2E_MODEL_STUB_HOST: '0.0.0.0' },
    stdio: 'inherit',
  });
  await waitForHealth(Date.now() + 10_000, `http://127.0.0.1:${E2E_MODEL_STUB_PORT}/health`);
  return stub;
}

// The database as the container sees it: the host's Postgres through the host gateway.
const containerDbUrl = new URL(E2E_DB_URL);
containerDbUrl.hostname = 'host.docker.internal';

/** Starts the image with the e2e settings, and waits until it answers its health check. */
async function startContainer(appEnv: 'production' | 'test'): Promise<string> {
  const name = `openkyc-e2e-${run}-${appEnv}`;
  containers.push(name);
  // The web and the worker share evidence storage, as docker-compose's volume has them do.
  const storage = `${name}-storage`;
  volumes.push(storage);
  const env = {
    ...E2E_SERVER_ENV,
    OLLAMA_BASE_URL: `http://host.docker.internal:${E2E_MODEL_STUB_PORT}/v1`,
    APP_ENV: appEnv,
    APP_URL: BASE_URL,
    DATABASE_URL: containerDbUrl.toString(),
  };
  docker(
    [
      'run',
      '--detach',
      '--name',
      name,
      '--add-host=host.docker.internal:host-gateway',
      '--volume',
      `${storage}:/app/data/storage`,
      '--publish',
      `127.0.0.1:${PORT}:3000`,
      ...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
      IMAGE,
    ],
    { quiet: true },
  );
  await waitForHealth(Date.now() + 60_000);
  // The worker runs from the same image, as docker-compose runs it, once the web has migrated.
  const worker = `${name}-worker`;
  containers.push(worker);
  docker(
    [
      'run',
      '--detach',
      '--name',
      worker,
      '--add-host=host.docker.internal:host-gateway',
      '--volume',
      `${storage}:/app/data/storage`,
      ...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
      IMAGE,
      'bun',
      'run',
      'apps/worker/src/index.ts',
    ],
    { quiet: true },
  );
  return name;
}

let exitCode = 1;
let stub: ChildProcess | undefined;
try {
  console.info('Vision self-check with networking off:');
  docker(['run', '--rm', '--network', 'none', IMAGE, 'bun', 'packages/vision/scripts/self-check.ts']);

  console.info('Booting in production mode:');
  await resetE2eDatabase(E2E_DB_URL);
  const production = await startContainer('production');
  const page = await fetch(`${BASE_URL}/login`);
  if (!page.ok || !(await page.text()).includes('<div id="root">')) {
    throw new Error(`The console page did not load (HTTP ${page.status}).`);
  }
  docker(['rm', '--force', production, `${production}-worker`], { quiet: true });
  console.info('ok      healthy, migrations applied, console served');

  await resetE2eDatabase(E2E_DB_URL);
  stub = await startModelStub();
  const suiteContainer = await startContainer('test');
  const suite = spawnSync('pnpm', ['exec', 'playwright', 'test'], {
    stdio: 'inherit',
    // The suite reads sign-in codes from this container's log.
    env: { ...process.env, E2E_BASE_URL: BASE_URL, E2E_CONTAINER: suiteContainer },
  });
  exitCode = suite.status ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  stub?.kill();
  for (const name of containers) {
    if (exitCode !== 0) spawnSync('docker', ['logs', '--tail', '60', name], { stdio: 'inherit' });
    spawnSync('docker', ['rm', '--force', name], { stdio: 'ignore' });
  }
  for (const name of volumes) spawnSync('docker', ['volume', 'rm', '--force', name], { stdio: 'ignore' });
}
process.exit(exitCode);
