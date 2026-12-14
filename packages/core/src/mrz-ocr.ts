/**
 * Field-aware correction of MRZ lines read by OCR, following the layouts in ICAO Doc 9303
 * (parts 4, 5 and 6). OCR-B letters and digits that look alike (O/0, I/1, S/5, B/8, Z/2, G/6)
 * are fixed by position: a date can only hold digits and a state code only letters. In fields
 * that hold both, a swap is kept only when it is the single one that makes the check digits add
 * up; anything else is left as read, so the check digits fail and a person looks at it.
 */

type FieldType = 'alpha' | 'digit' | 'alnum' | 'check';
interface Field {
  line: number;
  start: number;
  end: number;
  type: FieldType;
}
interface Layout {
  lines: number;
  width: number;
  fields: Field[];
  /** Alphanumeric fields guarded by a check digit: [field start/end on its line, check digit position]. */
  guarded: { line: number; start: number; end: number; check: number }[];
  /** The composite check digit and the spans it covers, all on one line. */
  composite: { line: number; spans: [number, number][]; check: number };
}

const f = (line: number, start: number, end: number, type: FieldType): Field => ({ line, start, end, type });

const LAYOUTS: Record<'TD1' | 'TD2' | 'TD3', Layout> = {
  TD3: {
    lines: 2,
    width: 44,
    fields: [
      f(0, 0, 1, 'alpha'),
      f(0, 2, 5, 'alpha'),
      f(0, 5, 44, 'alpha'),
      f(1, 0, 9, 'alnum'),
      f(1, 9, 10, 'check'),
      f(1, 10, 13, 'alpha'),
      f(1, 13, 19, 'digit'),
      f(1, 19, 20, 'check'),
      f(1, 20, 21, 'alpha'),
      f(1, 21, 27, 'digit'),
      f(1, 27, 28, 'check'),
      f(1, 28, 42, 'alnum'),
      f(1, 42, 43, 'check'),
      f(1, 43, 44, 'check'),
    ],
    guarded: [{ line: 1, start: 0, end: 9, check: 9 }],
    composite: {
      line: 1,
      spans: [
        [0, 10],
        [13, 20],
        [21, 43],
      ],
      check: 43,
    },
  },
  TD2: {
    lines: 2,
    width: 36,
    fields: [
      f(0, 0, 1, 'alpha'),
      f(0, 2, 5, 'alpha'),
      f(0, 5, 36, 'alpha'),
      f(1, 0, 9, 'alnum'),
      f(1, 9, 10, 'check'),
      f(1, 10, 13, 'alpha'),
      f(1, 13, 19, 'digit'),
      f(1, 19, 20, 'check'),
      f(1, 20, 21, 'alpha'),
      f(1, 21, 27, 'digit'),
      f(1, 27, 28, 'check'),
      f(1, 28, 35, 'alnum'),
      f(1, 35, 36, 'check'),
    ],
    guarded: [{ line: 1, start: 0, end: 9, check: 9 }],
    composite: {
      line: 1,
      spans: [
        [0, 10],
        [13, 20],
        [21, 35],
      ],
      check: 35,
    },
  },
  TD1: {
    lines: 3,
    width: 30,
    fields: [
      f(0, 0, 1, 'alpha'),
      f(0, 2, 5, 'alpha'),
      f(0, 5, 14, 'alnum'),
      f(0, 14, 15, 'check'),
      f(0, 15, 30, 'alnum'),
      f(1, 0, 6, 'digit'),
      f(1, 6, 7, 'check'),
      f(1, 7, 8, 'alpha'),
      f(1, 8, 14, 'digit'),
      f(1, 14, 15, 'check'),
      f(1, 15, 18, 'alpha'),
      f(1, 18, 29, 'alnum'),
      f(1, 29, 30, 'check'),
      f(2, 0, 30, 'alpha'),
    ],
    guarded: [{ line: 0, start: 5, end: 14, check: 14 }],
    // TD1's composite spans two lines; only the document-number check guards its swaps.
    composite: { line: -1, spans: [], check: -1 },
  },
};

/** Most look-alike swaps tried in one field. More would let the search invent a valid number. */
const MAX_SWAPS = 2;

const TO_DIGIT: Record<string, string> = {
  O: '0',
  Q: '0',
  D: '0',
  I: '1',
  L: '1',
  Z: '2',
  S: '5',
  G: '6',
  B: '8',
};
const TO_ALPHA: Record<string, string> = { '0': 'O', '1': 'I', '2': 'Z', '5': 'S', '6': 'G', '8': 'B' };
const LOOKALIKE: Record<string, string> = { ...TO_DIGIT, ...TO_ALPHA };

/** ICAO 9303 check digit: weights 7, 3, 1; digits as themselves, A–Z as 10–35, filler as 0. */
export function mrzCheckDigit(value: string): number {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    const n = ch === '<' ? 0 : /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 55;
    sum += n * weights[i % 3]!;
  }
  return sum % 10;
}

function layoutFor(lines: string[]): { name: keyof typeof LAYOUTS; layout: Layout } | null {
  if (lines.length === 3) return { name: 'TD1', layout: LAYOUTS.TD1 };
  if (lines.length !== 2) return null;
  const longest = Math.max(lines[0]!.length, lines[1]!.length);
  return longest > 40 ? { name: 'TD3', layout: LAYOUTS.TD3 } : { name: 'TD2', layout: LAYOUTS.TD2 };
}

/** Fits a line to the layout's width. Name-only lines may gain or lose trailing filler; others must be exact. */
function fitWidth(line: string, width: number, nameOnly: boolean): string | null {
  if (line.length === width) return line;
  if (!nameOnly) return null;
  if (line.length < width) return line.padEnd(width, '<');
  return line.slice(width).replace(/</g, '') === '' ? line.slice(0, width) : null;
}

export interface MrzCorrection {
  format: 'TD1' | 'TD2' | 'TD3';
  lines: string[];
  /** Number of characters changed from what OCR read. */
  changes: number;
}

/** Returns the corrected lines, or null when the lines cannot be fitted to any MRZ layout. */
export function correctMrzOcr(rawLines: string[]): MrzCorrection | null {
  const cleaned = rawLines.map((l) => l.toUpperCase().replace(/[^A-Z0-9<]/g, ''));
  const found = layoutFor(cleaned);
  if (!found) return null;
  const { layout, name } = found;
  const nameLine = name === 'TD1' ? 2 : 0;
  const fitted = cleaned.map((l, i) => fitWidth(l, layout.width, i === nameLine));
  if (fitted.some((l) => l === null)) return null;
  const chars = (fitted as string[]).map((l) => l.split(''));
  let changes = 0;

  const set = (line: number, i: number, ch: string) => {
    if (chars[line]![i] !== ch) {
      chars[line]![i] = ch;
      changes++;
    }
  };
  for (const field of layout.fields) {
    for (let i = field.start; i < field.end; i++) {
      const ch = chars[field.line]![i]!;
      if ((field.type === 'digit' || field.type === 'check') && TO_DIGIT[ch])
        set(field.line, i, TO_DIGIT[ch]);
      if (field.type === 'alpha' && TO_ALPHA[ch]) set(field.line, i, TO_ALPHA[ch]);
    }
  }

  const compositeHolds = (rows: string[][]): boolean => {
    const c = layout.composite;
    if (c.line < 0) return true;
    const row = rows[c.line]!;
    const value = c.spans.map(([from, to]) => row.slice(from, to).join('')).join('');
    return mrzCheckDigit(value) === Number(row[c.check]);
  };

  for (const g of layout.guarded) {
    const row = chars[g.line]!;
    const expected = Number(row[g.check]);
    const value = row.slice(g.start, g.end).join('');
    if (Number.isNaN(expected) || mrzCheckDigit(value) === expected) continue;
    const ambiguous = [...value].flatMap((ch, i) => (LOOKALIKE[ch] ? [i] : []));
    // Fewest swaps first; stop at the first size that yields anything, and accept only a unique answer.
    for (let size = 1; size <= Math.min(MAX_SWAPS, ambiguous.length); size++) {
      const fixes = combinations(ambiguous, size)
        .map((positions) => {
          const candidate = [...value];
          for (const pos of positions) candidate[pos] = LOOKALIKE[candidate[pos]!]!;
          return candidate.join('');
        })
        .filter((candidate) => {
          if (mrzCheckDigit(candidate) !== expected) return false;
          const trial = chars.map((r) => [...r]);
          [...candidate].forEach((ch, i) => (trial[g.line]![g.start + i] = ch));
          return compositeHolds(trial);
        });
      if (fixes.length === 0) continue;
      if (fixes.length === 1) [...fixes[0]!].forEach((ch, i) => set(g.line, g.start + i, ch));
      break;
    }
  }

  return { format: name, lines: chars.map((c) => c.join('')), changes };
}

function combinations<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  return items.flatMap((item, i) =>
    combinations(items.slice(i + 1), size - 1).map((rest) => [item, ...rest]),
  );
}
