// Brings docker-compose.yml up as an operator would, in production mode with generated secrets, runs
// the journey in e2e/compose against it, and takes the stack and its volumes down again, pass or
// fail. Build the image first: docker build -t openkyc:local .
// Usage: pnpm test:e2e:compose
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env['E2E_COMPOSE_PORT'] ?? 3180);
const BASE_URL = `http://localhost:${PORT}`;
const PROJECT = `openkyc-e2e-${randomBytes(4).toString('hex')}`;
const secret = () => randomBytes(32).toString('hex');
const setupToken = secret();

// The Compose plugin (`docker compose`) where there is one, else the standalone `docker-compose`.
const compose: [string, ...string[]] =
  spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status === 0
    ? ['docker', 'compose']
    : ['docker-compose'];

const dir = mkdtempSync(join(tmpdir(), 'openkyc-compose-'));
const envFile = join(dir, '.env');
writeFileSync(
  envFile,
  [
    `APP_URL=${BASE_URL}`,
    `WEB_BIND=127.0.0.1:${PORT}`,
    `POSTGRES_PASSWORD=${secret()}`,
    `BETTER_AUTH_SECRET=${secret()}`,
    `OPENKYC_MASTER_KEY=${secret()}`,
    `OPENKYC_SETUP_TOKEN=${setupToken}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
);

function run(args: string[], options: { quiet?: boolean } = {}): number {
  const [command, ...rest] = compose;
  const result = spawnSync(
    command,
    [...rest, '-p', PROJECT, '--env-file', envFile, '-f', 'docker-compose.yml', ...args],
    {
      stdio: options.quiet ? 'ignore' : 'inherit',
    },
  );
  return result.status ?? 1;
}

let exitCode = 1;
try {
  console.info(`Starting docker-compose.yml as ${PROJECT} on ${BASE_URL}:`);
  if (run(['up', '--detach', '--no-build', '--wait', '--wait-timeout', '240']) !== 0) {
    throw new Error('The stack did not become healthy.');
  }
  const suite = spawnSync(
    'pnpm',
    ['exec', 'playwright', 'test', '--config', 'e2e/compose/playwright.config.ts'],
    {
      stdio: 'inherit',
      env: { ...process.env, E2E_BASE_URL: BASE_URL, E2E_SETUP_TOKEN: setupToken },
    },
  );
  // Compose reports a successful stop even if it had to kill a process after its grace period.
  if (run(['stop', 'web', 'worker']) !== 0) throw new Error('Could not stop the services.');
  const stopped = spawnSync(
    'docker',
    [
      'ps',
      '--all',
      '--filter',
      `label=com.docker.compose.project=${PROJECT}`,
      '--filter',
      'exited=0',
      '--format',
      '{{.Label "com.docker.compose.service"}}',
    ],
    { encoding: 'utf8' },
  );
  const clean = stopped.stdout?.trim().split('\n') ?? [];
  for (const service of ['web', 'worker']) {
    if (!clean.includes(service)) throw new Error(`${service} did not exit cleanly.`);
  }
  exitCode = suite.status ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  if (exitCode !== 0) run(['logs', '--tail', '80', 'web', 'worker']);
  run(['down', '--volumes', '--remove-orphans'], { quiet: true });
  rmSync(dir, { recursive: true, force: true });
}
process.exit(exitCode);
