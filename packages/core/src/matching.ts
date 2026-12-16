import { sameCountry } from './countries.ts';

// Legal forms written in other scripts, dropped as the Latin ones are: two companies are not alike
// because both are limited companies. JavaScript's \b only sees ASCII letters, so these go by token.
const OTHER_SCRIPT_LEGAL_FORMS = new Set([
  // Russia, Belarus, Kazakhstan, Ukraine
  'ооо',
  'оао',
  'зао',
  'пао',
  'ао',
  'нао',
  'одо',
  'тоо',
  'тов',
  'пат',
  'прат',
  'ип',
  // Bulgaria, Serbia, North Macedonia
  'оод',
  'еоод',
  'ад',
  'еад',
  'доо',
  'дооел',
  // Greece
  'αε',
  'επε',
  'ικε',
]);

const unaccented = (raw: string): string =>
  raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '')
    .replace(/[\u02bb\u02bc\ua78b\ua78c]/gi, ' ')
    .toLowerCase();

const wordsOnly = (text: string): string =>
  text
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Lower case, without accents or punctuation, one space between words: text as it is compared. */
export function foldText(raw: string): string {
  return wordsOnly(unaccented(raw));
}

export function normalizeEntityName(raw: string): string {
  return wordsOnly(
    unaccented(raw).replace(
      /\b(ltd|limited|llc|inc|incorporated|corp|corporation|plc|bv|b\.v\.|gmbh|sarl|sas|ag|sa)\b/g,
      ' ',
    ),
  )
    .split(' ')
    .filter((token) => !OTHER_SCRIPT_LEGAL_FORMS.has(token))
    .join(' ');
}

export function jaroWinklerSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeEntityName(aRaw);
  const b = normalizeEntityName(bRaw);
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;
  if (a === b) return 1;

  const matchDistance = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatches = Array.from({ length: a.length }, () => false);
  const bMatches = Array.from({ length: b.length }, () => false);

  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatches[j] || a[i] !== b[j]) continue;
      aMatches[i] = true;
      bMatches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatches[i]) continue;
    while (!bMatches[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;

  let prefix = 0;
  const maxPrefix = Math.min(4, a.length, b.length);
  for (let i = 0; i < maxPrefix; i++) {
    if (a[i] === b[i]) prefix++;
    else break;
  }

  return Number((jaro + prefix * 0.1 * (1 - jaro)).toFixed(4));
}

export function tokenOverlapSimilarity(aRaw: string, bRaw: string): number {
  const aTokens = normalizeEntityName(aRaw).split(' ').filter(Boolean);
  const bTokens = normalizeEntityName(bRaw).split(' ').filter(Boolean);
  if (aTokens.length === 0 || bTokens.length === 0) return 0;

  const setA = new Set(aTokens);
  const setB = new Set(bTokens);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared++;
  }
  const minSize = Math.min(setA.size, setB.size);
  const unionSize = new Set([...setA, ...setB]).size;
  const containment = shared / minSize;
  const jaccard = shared / unionSize;
  return Number((containment * 0.65 + jaccard * 0.35).toFixed(4));
}

export interface NameMatchScore {
  score: number;
  birthYearDelta: number | null;
  nationalityMatch: boolean | null;
}

function scriptForms(raw: string): string[] {
  const full = normalizeEntityName(raw);
  const tokens: string[] = [];
  for (const token of full.split(' ')) {
    let segment = '';
    let script: 'latin' | 'other' | undefined;
    for (const character of token) {
      const nextScript = /\p{L}/u.test(character)
        ? /\p{Script=Latin}/u.test(character)
          ? 'latin'
          : 'other'
        : undefined;
      if (script && nextScript && nextScript !== script) {
        tokens.push(segment);
        segment = '';
      }
      segment += character;
      if (nextScript) script = nextScript;
    }
    if (segment) tokens.push(segment);
  }
  const hasNonLatinScript = (token: string) => /\p{L}/u.test(token) && !/\p{Script=Latin}/u.test(token);
  const latin = tokens.filter((token) => !hasNonLatinScript(token)).join(' ');
  return [full, /\p{Script=Latin}/u.test(latin) ? latin : '', tokens.filter(hasNonLatinScript).join(' ')];
}

export function scoreWatchlistCandidate(
  query: { name: string; birthYear?: number; nationality?: string },
  candidate: { name: string; aliases?: string[]; birthYear?: number; nationality?: string },
): NameMatchScore {
  const names = [candidate.name, ...(candidate.aliases ?? [])];
  const queryForms = scriptForms(query.name);
  let best = 0;
  for (const candName of names) {
    const candidateForms = scriptForms(candName);
    for (const [index, queryForm] of queryForms.entries()) {
      const candidateForm = candidateForms[index];
      if (!queryForm || !candidateForm) continue;
      const jw = jaroWinklerSimilarity(queryForm, candidateForm);
      const tok = tokenOverlapSimilarity(queryForm, candidateForm);
      const combined = jw * 0.55 + tok * 0.45;
      if (combined > best) best = combined;
    }
  }

  let birthYearDelta: number | null = null;
  if (query.birthYear !== undefined && candidate.birthYear !== undefined) {
    birthYearDelta = Math.abs(query.birthYear - candidate.birthYear);
    if (birthYearDelta === 0) best = Math.min(1, best + 0.08);
    else if (birthYearDelta >= 10) best = Math.max(0, best - 0.06);
  }

  // Unknown unless both are countries this reads: `IRN` and `IR` agree, and a list that writes
  // `Iran` must not make a match look less likely.
  const nationalityMatch = sameCountry(query.nationality, candidate.nationality);
  if (nationalityMatch) best = Math.min(1, best + 0.05);

  return {
    score: Number(best.toFixed(3)),
    birthYearDelta,
    nationalityMatch,
  };
}
