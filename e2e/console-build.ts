import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
/** What the console bundle is built from: its own code and the shared core it imports. */
const SOURCES = ['apps/web/src', 'apps/web/index.html', 'packages/core/src'];
const BUILT = 'apps/web/dist/index.html';

const newestChange = (path: string): number => {
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((name) => newestChange(join(path, name))));
};

/**
 * The tests serve the built console, so a build older than its sources tests old code and passes
 * or fails for the wrong reason. Stop before that happens.
 */
export function assertConsoleBuildCurrent(): void {
  if (process.env['E2E_BASE_URL']) return;
  const built = join(root, BUILT);
  const hint = 'Run `pnpm --filter @openkyc/web build` first.';
  if (!existsSync(built)) throw new Error(`The console is not built. ${hint}`);
  const sources = Math.max(...SOURCES.map((p) => newestChange(join(root, p))));
  if (sources > statSync(built).mtimeMs) {
    throw new Error(`The console build is older than its sources. ${hint}`);
  }
}
