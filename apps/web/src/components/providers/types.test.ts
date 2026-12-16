import { describe, expect, it } from 'vitest';
import { freshJudgeKey } from './types.ts';

const rows = (...keys: string[]) => keys.map((key) => ({ key, value: '' }));

describe('a new judge row', () => {
  it('gets a key no row holds, even when the list was mounted again with rows it kept', () => {
    expect(freshJudgeKey([])).toBe('new-1');
    expect(freshJudgeKey(rows('new-1'))).toBe('new-2');
    expect(freshJudgeKey(rows('saved-0', 'new-2'))).toBe('new-3');
    expect(freshJudgeKey(rows('new-2', 'new-3'))).toBe('new-4');
  });
});
