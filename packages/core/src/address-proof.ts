import { foldText } from './matching.ts';
import type { PersonProfile } from './types.ts';

type DeclaredAddress = NonNullable<PersonProfile['address']>;

export interface AddressProofInput {
  /** The document's text: lines top to bottom, page by page. */
  pages: ReadonlyArray<readonly string[]>;
  /** The name the applicant gave. */
  name: string | undefined;
  /** The address the business's system sent with the case, if it sent one. */
  address: DeclaredAddress | undefined;
  /** When the applicant sent the document: its age is measured to here, not to today. */
  submittedAt: Date;
  maxAgeDays: number;
}

/** Why a PDF's text was not read: always a reason from this list, never the reader's own message. */
export type PdfNotReadReason = 'too_large' | 'not_pdf' | 'encrypted' | 'unreadable' | 'no_text' | 'timeout';

export interface AddressProofJudgment {
  /** Whether the document holds enough text to judge at all. */
  legible: boolean;
  nameFound: boolean;
  address: 'found' | 'not_found' | 'not_given';
  date: { status: 'recent' | 'too_old' | 'not_found'; newest: string | null; ageDays: number | null };
}

/**
 * What the worker found in a PDF proof of address, for the agents. The document's text itself is
 * never part of it.
 */
export type AddressProofReading =
  | { evidenceId: string; status: 'not_read'; why: PdfNotReadReason | 'too_little_text' }
  | ({ evidenceId: string; status: 'judged' } & Omit<AddressProofJudgment, 'legible'>);

/** Fewer letters than this is a scan with a stray word, not a statement. */
const MIN_LETTERS = 40;
/** Where an address is looked for: from just above the addressee's name to a few lines below. */
const ABOVE_NAME = 2;
const BELOW_NAME = 6;
const DAY_MS = 86_400_000;

/** Words in a street that say nothing about which street it is. */
const STREET_WORDS = new Set(
  'the and of street st road rd lane ln avenue ave drive dr close way court ct place pl crescent cres terrace gardens grove square sq park hill house flat unit apartment apt suite floor block building'.split(
    ' ',
  ),
);

const words = (text: string) => foldText(text).split(' ').filter(Boolean);

/** A line's tokens as printed: punctuation at the ends goes, inside stays, so 1,018.00 is one token. */
const printedTokens = (line: string) =>
  line
    .split(/[\s/]+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase())
    .filter(Boolean);

interface Hit {
  page: number;
  line: number;
}

/** Capital letters standing alone, as initials are printed: the A in "A Eriksson" or "ERIKSSON, A M". */
const INITIAL = /(?<!\p{L})\p{Lu}(?!\p{L})/gu;
const initialsOf = (line: string) =>
  new Set([...line.normalize('NFC').matchAll(INITIAL)].map(([m]) => foldText(m)));

/**
 * Lines that name the person: the surname with one of the given names in full. An initial does
 * not count, because A. Eriksson may be anyone in the household. Only where the business sent the
 * given names as initials are initials compared, each as a capital, so the word "a" is not one.
 */
function nameHits(pages: AddressProofInput['pages'], name: string | undefined): Hit[] {
  const tokens = words(name ?? '');
  const surname = tokens.at(-1);
  const given = tokens.slice(0, -1);
  const inFull = given.filter((word) => word.length > 1);
  if (!surname || surname.length < 2) return [];
  const namesGiven = (text: string, on: ReadonlySet<string>) =>
    inFull.length > 0 ? inFull.some((word) => on.has(word)) : given.every((i) => initialsOf(text).has(i));
  const hits: Hit[] = [];
  pages.forEach((lines, page) =>
    lines.forEach((text, line) => {
      const on = new Set(words(text));
      if (on.has(surname) && namesGiven(text, on)) hits.push({ page, line });
    }),
  );
  return hits;
}

/** Whether these lines hold the postcode as printed tokens, spaces ignored. */
// A postcode is compared without its spaces and dashes on both sides, so 12345-6789 matches
// whether it was sent or printed with the dash. Commas and points stay, so 4,018.00 is an amount.
const postcodeForm = (text: string) => text.toLowerCase().replace(/[\s\p{Pd}]/gu, '');

function hasPostcode(lines: readonly string[], postcode: string): boolean {
  const wanted = postcodeForm(postcode);
  if (!/[\p{L}\p{N}]/u.test(wanted)) return false;
  return lines.some((line) => {
    const tokens = printedTokens(line).map(postcodeForm);
    return tokens.some((_, i) => [1, 2, 3].some((n) => tokens.slice(i, i + n).join('') === wanted));
  });
}

/**
 * Whether these lines hold an address line: every word that names its street, so 12 Old Church
 * Road is not 12 Old Mill Road; each of its numbers on a line with a word of the address, so the 3
 * in "3 December" is not flat 3; and a number on a line with one of its street's words.
 */
function hasStreet(lines: readonly string[], line1: string): boolean {
  const numbers = printedTokens(line1.replace(/,/g, ' ')).filter((token) => /\d/.test(token));
  const all = words(line1).filter((word) => /^\p{L}{3,}$/u.test(word));
  const distinctive = all.filter((word) => !STREET_WORDS.has(word));
  const streetWords = distinctive.length > 0 ? distinctive : all;
  const tokensOf = lines.map((line) => new Set(printedTokens(line.replace(/,/g, ' '))));
  const wordsOf = lines.map((line) => new Set(words(line)));
  if (!streetWords.every((word) => wordsOf.some((on) => on.has(word)))) return false;
  if (numbers.length > 0) {
    const withAddressWord = (i: number) => all.length === 0 || all.some((w) => wordsOf[i]?.has(w));
    const everyNumber = numbers.every((n) => lines.some((_, i) => tokensOf[i]?.has(n) && withAddressWord(i)));
    const numberWithWord = lines.some(
      (_, i) =>
        numbers.some((n) => tokensOf[i]?.has(n)) &&
        (streetWords.length === 0 || streetWords.some((w) => wordsOf[i]?.has(w))),
    );
    return everyNumber && numberWithWord;
  }
  const needed = Math.min(2, streetWords.length);
  return needed > 0 && wordsOf.some((on) => streetWords.filter((w) => on.has(w)).length >= needed);
}

function blockAround(pages: AddressProofInput['pages'], hit: Hit): readonly string[] {
  return pages[hit.page]?.slice(Math.max(0, hit.line - ABOVE_NAME), hit.line + BELOW_NAME + 1) ?? [];
}

function addressIn(block: readonly string[], address: DeclaredAddress): boolean {
  if (!hasStreet(block, address.line1)) return false;
  // A flat or unit number sent on the second line must be there too, so flat 4 is not flat 3. A
  // building name alone is not needed: bills often leave it out.
  const unit = address.line2?.trim();
  if (unit && /\d/.test(unit) && !hasStreet(block, unit)) return false;
  if (address.postalCode?.trim()) return hasPostcode(block, address.postalCode);
  const city = words(address.city);
  return city.length > 0 && block.some((line) => city.every((w) => new Set(words(line)).has(w)));
}

const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// A date counts only on its own, not inside a longer run of numbers such as a reference, a phone
// number or a sort code: nothing numeric runs into it on either side.
const ALONE_BEFORE = '(?<![\\d/.-])';
const ALONE_AFTER = '(?![\\d/.-]*\\d)';
const ISO_DATE = new RegExp(`${ALONE_BEFORE}(\\d{4})-(\\d{1,2})-(\\d{1,2})${ALONE_AFTER}`, 'g');
const DAY_MONTH_YEAR = new RegExp(
  `${ALONE_BEFORE}\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${MONTH}\\.?,?[\\s-]+(\\d{4})${ALONE_AFTER}`,
  'g',
);
const MONTH_DAY_YEAR = new RegExp(
  `\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})${ALONE_AFTER}`,
  'g',
);
// With the same separator twice.
const NUMERIC_DATE = new RegExp(
  `${ALONE_BEFORE}(\\d{1,2})([/.-])(\\d{1,2})\\2(\\d{4}|\\d{2})${ALONE_AFTER}`,
  'g',
);

/** A calendar day as a UTC timestamp, or null when no such day exists. */
function day(year: number, month: number, date: number): number | null {
  const at = Date.UTC(year, month - 1, date);
  const d = new Date(at);
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === date ? at : null;
}

const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3)) + 1;

/**
 * Every date a line states. A date such as 03/04/2026 reads two ways; it counts as the older of
 * the two, so it can make a document look old but never newer than it may be.
 */
export function datesIn(line: string): number[] {
  const text = line.toLowerCase();
  const found: Array<number | null> = [];
  for (const [, y, m, d] of text.matchAll(ISO_DATE)) found.push(day(Number(y), Number(m), Number(d)));
  for (const [, d, m, y] of text.matchAll(DAY_MONTH_YEAR))
    found.push(day(Number(y), monthOf(m ?? ''), Number(d)));
  for (const [, m, d, y] of text.matchAll(MONTH_DAY_YEAR))
    found.push(day(Number(y), monthOf(m ?? ''), Number(d)));
  for (const [, a, separator, b, y] of text.matchAll(NUMERIC_DATE)) {
    // A two-digit year counts only after slashes: 11-12-26 is as likely a bank sort code.
    if ((y ?? '').length === 2 && separator !== '/') continue;
    const year = (y ?? '').length === 2 ? 2000 + Number(y) : Number(y);
    const readings = [day(year, Number(b), Number(a)), day(year, Number(a), Number(b))].filter(
      (at): at is number => at !== null,
    );
    found.push(readings.length > 0 ? Math.min(...readings) : null);
  }
  return found.filter((at): at is number => at !== null);
}

function newestDate(pages: AddressProofInput['pages'], submittedAt: Date, maxAgeDays: number) {
  const sent = Date.UTC(submittedAt.getUTCFullYear(), submittedAt.getUTCMonth(), submittedAt.getUTCDate());
  // A due date or a next reading after the document was sent says nothing about when it was issued.
  const past = pages.flatMap((lines) => lines.flatMap(datesIn)).filter((at) => at <= sent);
  if (past.length === 0) return { status: 'not_found' as const, newest: null, ageDays: null };
  const newest = Math.max(...past);
  const ageDays = Math.round((sent - newest) / DAY_MS);
  return {
    status: ageDays <= maxAgeDays ? ('recent' as const) : ('too_old' as const),
    newest: new Date(newest).toISOString().slice(0, 10),
    ageDays,
  };
}

/**
 * What a proof of address states: the applicant's name, the address the business sent, and a
 * recent date. It says whether the document states them, not whether the document is genuine.
 * The address counts only near the name, on the same page, so a postcode elsewhere on a
 * statement, or a number that only matches as part of an amount, does not.
 */
export function judgeAddressProof(input: AddressProofInput): AddressProofJudgment {
  const letters = input.pages.flat().join('').match(/\p{L}/gu)?.length ?? 0;
  if (letters < MIN_LETTERS) {
    return {
      legible: false,
      nameFound: false,
      address: input.address ? 'not_found' : 'not_given',
      date: { status: 'not_found', newest: null, ageDays: null },
    };
  }
  const hits = nameHits(input.pages, input.name);
  const { address } = input;
  return {
    legible: true,
    nameFound: hits.length > 0,
    address: !address
      ? 'not_given'
      : hits.some((hit) => addressIn(blockAround(input.pages, hit), address))
        ? 'found'
        : 'not_found',
    date: newestDate(input.pages, input.submittedAt, input.maxAgeDays),
  };
}
