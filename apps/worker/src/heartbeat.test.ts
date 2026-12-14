import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'openkyc-heartbeat-'));
process.env['WORKER_HEARTBEAT_FILE'] = join(dir, 'heartbeat');
const { beat, isAlive, HEARTBEAT_MAX_AGE_MS } = await import('./heartbeat.ts');

describe('worker heartbeat', () => {
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('is unhealthy before the loop first reaches the database', () => {
    expect(isAlive()).toBe(false);
  });

  it('is healthy after a recent pass and unhealthy once it goes stale', () => {
    const now = 1_000_000_000_000;
    beat(now);
    expect(isAlive(now + 1_000)).toBe(true);
    expect(isAlive(now + HEARTBEAT_MAX_AGE_MS + 1)).toBe(false);
  });
});
