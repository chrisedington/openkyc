import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TRANSITION_TABLE } from '../src/index.ts';

// A transition the table allows but nothing sends is a setting or a path that does nothing. Each
// event the case lifecycle lists must be sent by some code outside the state machine, and the
// lifecycle document must list the same events as the table.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKIP = new Set(['node_modules', 'dist', 'test', 'tests', 'migrations', 'e2e', 'www']);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : sources(path);
    const isCode = /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name);
    return isCode && !entry.name.startsWith('state-machine') ? [path] : [];
  });
}

const events = [...new Set(TRANSITION_TABLE.map((row) => row.event))];
const code = [...sources(join(ROOT, 'apps')), ...sources(join(ROOT, 'packages'))]
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

describe('case lifecycle', () => {
  it.each(events)('sends %s from somewhere', (event) => {
    expect(code.includes(`type: '${event}'`)).toBe(true);
  });

  it('documents the same events the table allows', () => {
    const doc = readFileSync(join(ROOT, 'docs/case-lifecycle.md'), 'utf8');
    const documented = new Set(
      [...doc.matchAll(/^\| (?:`\w+`|any non-final) \| `(\w+)` \|/gm)].map((m) => m[1]),
    );
    expect([...documented].toSorted()).toEqual(events.toSorted());
  });
});
