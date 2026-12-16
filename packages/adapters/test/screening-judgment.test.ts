import { describe, expect, it } from 'vitest';
import { DeterministicDecisionAdapter } from '../src/index.ts';

const judged = (subjectNationality: string, matchedNationality: string) =>
  new DeterministicDecisionAdapter()
    .judgeScreeningMatch({
      subjectName: 'Anna Maria Eriksson',
      subjectBirthYear: 1974,
      subjectNationality,
      matchedName: 'Anna Maria Eriksson',
      matchedBirthYear: 1974,
      matchedNationality,
      listName: 'Utopia list',
      programs: ['TEST'],
    })
    .then((j) => j.sameEntityProbability);

describe('the built-in judgment of a screening match', () => {
  it('counts a nationality written in two letters or three as the same country', async () => {
    const same = await judged('GB', 'GB');
    expect(await judged('GBR', 'GB')).toBe(same);
    expect(await judged('gb', 'GBR')).toBe(same);
  });

  it('counts another country against the match, and a value it cannot read as neither', async () => {
    const unknown = await judged('Iran', 'IR');
    expect(await judged('GB', 'FR')).toBeLessThan(unknown);
    expect(await judged('GB', 'GB')).toBeGreaterThan(unknown);
  });
});
