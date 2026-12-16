import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Where the IP location databases are. A relative OPENKYC_IP_DATA_DIR is read from the repository
 * root, so the fetch script and the server agree whichever folder each command runs in.
 */
export function ipDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const set = env['OPENKYC_IP_DATA_DIR'];
  if (!set) return resolve(REPOSITORY_ROOT, 'packages/adapters/ip-data');
  return isAbsolute(set) ? set : resolve(REPOSITORY_ROOT, set);
}
