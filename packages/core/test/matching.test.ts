import { expect, it } from 'vitest';
import { scoreWatchlistCandidate } from '../src/matching.ts';

it('scores an exact non-Latin name as an exact watchlist match', () => {
  expect(scoreWatchlistCandidate({ name: 'مثال خيالي' }, { name: 'مثال خيالي' }).score).toBe(1);
});

it('keeps both renderings of a mixed-script list name searchable', () => {
  const listed = { name: 'مثال خيالي Specimen' };
  expect(scoreWatchlistCandidate({ name: 'Specimen' }, listed).score).toBeGreaterThanOrEqual(0.78);
  expect(scoreWatchlistCandidate({ name: 'مثال خيالي' }, listed).score).toBeGreaterThanOrEqual(0.78);
});

it('matches adjacent Latin and native-script renderings in a list name', () => {
  const listed = { name: 'مثال خياليSpecimen' };
  expect(scoreWatchlistCandidate({ name: 'Specimen' }, listed).score).toBeGreaterThanOrEqual(0.78);
  expect(scoreWatchlistCandidate({ name: 'مثال خيالي' }, listed).score).toBeGreaterThanOrEqual(0.78);
});

it('does not split Arabic words at optional vowel marks', () => {
  const query = { name: 'Specimen مِثَال خَيَالِي' };
  const listed = { name: 'Specimen مثال خيالي' };
  expect(scoreWatchlistCandidate(query, listed).score).toBeGreaterThanOrEqual(0.78);
});

it('does not match unrelated Latin names through a shared non-ASCII letter', () => {
  expect(scoreWatchlistCandidate({ name: 'Søren Sample' }, { name: 'Bjørn Example' }).score).toBeLessThan(
    0.78,
  );
  expect(scoreWatchlistCandidate({ name: 'Łukasz Sample' }, { name: 'Łucja Example' }).score).toBeLessThan(
    0.78,
  );
});

it('keeps Latin saltillo and apostrophe name separators equivalent', () => {
  expect(
    scoreWatchlistCandidate({ name: 'SpecimenꞌExample' }, { name: "Specimen'Example" }).score,
  ).toBeGreaterThanOrEqual(0.78);
});

it('does not match two companies through a legal form written in another script', () => {
  expect(scoreWatchlistCandidate({ name: 'ООО Specimen' }, { name: 'ООО Example' }).score).toBeLessThan(0.78);
  expect(scoreWatchlistCandidate({ name: 'ООО Образец' }, { name: 'ООО Пример' }).score).toBeLessThan(0.78);
});

it('matches a company with or without its legal form in another script', () => {
  expect(scoreWatchlistCandidate({ name: 'Образец' }, { name: 'ООО «Образец»' }).score).toBe(1);
  expect(scoreWatchlistCandidate({ name: 'Specimen' }, { name: 'ООО Specimen' }).score).toBe(1);
});

it('matches a name that mixes scripts to a list entry giving the name in both', () => {
  expect(
    scoreWatchlistCandidate({ name: 'Образец Holding' }, { name: 'Obrazets Образец' }).score,
  ).toBeGreaterThanOrEqual(0.78);
});

it('does not match unrelated Arabic names through a shared number', () => {
  expect(
    scoreWatchlistCandidate({ name: 'شركة النور ١٢٣' }, { name: 'مؤسسة السلام ١٢٣' }).score,
  ).toBeLessThan(0.78);
});
