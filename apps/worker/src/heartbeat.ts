import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Where the worker records that its loop is alive; the container health check reads it. */
export const HEARTBEAT_FILE =
  process.env['WORKER_HEARTBEAT_FILE'] || join(tmpdir(), 'openkyc-worker-heartbeat');

/** Longer than the slowest job, so a long investigation does not look like a hung worker. */
export const HEARTBEAT_MAX_AGE_MS = 5 * 60_000;

/** Records a successful pass of the worker loop. A failure to write is not worth stopping for. */
export function beat(now = Date.now()): void {
  try {
    writeFileSync(HEARTBEAT_FILE, String(now));
  } catch {
    // The health check will report the worker unhealthy, which is the right signal.
  }
}

export function isAlive(now = Date.now()): boolean {
  try {
    const last = Number(readFileSync(HEARTBEAT_FILE, 'utf8'));
    return Number.isFinite(last) && now - last < HEARTBEAT_MAX_AGE_MS;
  } catch {
    return false;
  }
}
