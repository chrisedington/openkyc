import type { RecordFieldMatch } from './contracts.ts';

/** Upper case, accents and punctuation gone, one space between words. */
function normalised(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const words = (value: string) => new Set(normalised(value).split(' ').filter(Boolean));

/**
 * How a name sent compares with the one on record, word by word: all of the sent words on record is
 * a full match, some of them a partial match, none a mismatch. A record that holds more given names
 * than the person gave still matches in full.
 */
export function compareName(sent: string, onRecord: string): RecordFieldMatch {
  const given = words(sent);
  const held = words(onRecord);
  if (given.size === 0 || held.size === 0) return 'no_match';
  const found = [...given].filter((w) => held.has(w)).length;
  return found === given.size ? 'full_match' : found > 0 ? 'partial_match' : 'no_match';
}

/** A date compared as written: the same calendar day, or not. */
export const compareDate = (sent: string, onRecord: string): RecordFieldMatch =>
  sent.trim().slice(0, 10) === onRecord.trim().slice(0, 10) ? 'full_match' : 'no_match';

/** The outcome of a set of field comparisons: every field matching, some, or the key ones failing. */
export function outcomeOf(
  fields: Partial<Record<string, RecordFieldMatch>>,
  decisive: readonly string[],
): 'match' | 'partial_match' | 'no_match' {
  const results = Object.values(fields);
  if (decisive.some((field) => fields[field] === 'no_match')) return 'no_match';
  return results.every((r) => r === 'full_match') ? 'match' : 'partial_match';
}
