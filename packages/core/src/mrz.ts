import { parse } from 'mrz';
import { sameCountry } from './countries.ts';

export interface MrzValidationResult {
  valid: boolean;
  format: string;
  documentCode: string | null;
  issuingState: string | null;
  lastName: string | null;
  firstName: string | null;
  documentNumber: string | null;
  /**
   * The optional data fields, where many issuers print a national ID number (a South African
   * passport's personal number field, for example). Filler removed; empty fields left out.
   */
  optionalData: string[];
  nationality: string | null;
  birthDate: string | null;
  expirationDate: string | null;
  sex: string | null;
  isExpired: boolean;
  isSpecimen: boolean;
  checkDigitsValid: boolean;
  /** The MRZ fields that failed validation, by name. Unlike the warnings, these never hold a value. */
  failedFields: string[];
  warnings: string[];
  rawLines: string[];
}

function expandMrzDate(
  yymmdd: string | null | undefined,
  kind: 'birth' | 'expiry',
  now: Date,
): string | null {
  if (!yymmdd || !/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number.parseInt(yymmdd.slice(0, 2), 10);
  const mm = yymmdd.slice(2, 4);
  const dd = yymmdd.slice(4, 6);
  const currentTwoDigitYear = now.getUTCFullYear() % 100;
  let fullYear: number;
  if (kind === 'birth') {
    fullYear = yy <= currentTwoDigitYear ? 2000 + yy : 1900 + yy;
  } else {
    fullYear = yy <= currentTwoDigitYear + 20 ? 2000 + yy : 1900 + yy;
  }
  return `${fullYear}-${mm}-${dd}`;
}

export function validateMrz(inputLines: string[] | string, now: Date = new Date()): MrzValidationResult {
  const rawLines = (Array.isArray(inputLines) ? inputLines : inputLines.split(/\r?\n/))
    .map((line) => line.trim().toUpperCase().replace(/\s+/g, ''))
    .filter((line) => line.length > 0);

  if (rawLines.length < 2 || rawLines.length > 3) {
    return {
      valid: false,
      format: 'unknown',
      documentCode: null,
      issuingState: null,
      lastName: null,
      firstName: null,
      documentNumber: null,
      optionalData: [],
      nationality: null,
      birthDate: null,
      expirationDate: null,
      sex: null,
      isExpired: false,
      isSpecimen: false,
      checkDigitsValid: false,
      failedFields: ['lineCount'],
      warnings: [`Expected 2 or 3 MRZ lines, received ${rawLines.length}`],
      rawLines,
    };
  }

  try {
    const parsed = parse(rawLines, { autocorrect: false });
    const rawDetailValue = (field: string): string | null => {
      const range = parsed.details.find((d) => d.field === field)?.ranges[0];
      if (!range) return null;
      const slice = rawLines[range.line]?.slice(range.start, range.end) ?? '';
      const cleaned = slice.replace(/</g, '');
      return cleaned.length > 0 ? cleaned : null;
    };

    const issuingRaw = parsed.fields.issuingState ?? rawDetailValue('issuingState');
    const nationalityRaw = parsed.fields.nationality ?? rawDetailValue('nationality');
    const isSpecimen = issuingRaw === 'UTO' || nationalityRaw === 'UTO';

    const warnings: string[] = [];
    const failedChecks = parsed.details.filter((d) => {
      if (d.valid) return false;
      if (isSpecimen && (d.field === 'issuingState' || d.field === 'nationality')) {
        const range = d.ranges[0];
        if (range && rawLines[range.line]?.slice(range.start, range.end) === 'UTO') {
          return false;
        }
      }
      return true;
    });
    for (const detail of failedChecks) {
      warnings.push(detail.error ?? `Invalid MRZ field: ${detail.label}`);
    }

    const birthDate = expandMrzDate(parsed.fields.birthDate, 'birth', now);
    const expirationDate = expandMrzDate(parsed.fields.expirationDate, 'expiry', now);
    const todayIso = now.toISOString().slice(0, 10);
    const isExpired = expirationDate !== null && expirationDate < todayIso;
    if (isExpired) {
      warnings.push(`Document expired on ${expirationDate}`);
    }

    const checkDigitErrors = failedChecks.filter((d) => d.field?.includes('CheckDigit'));
    const checkDigitsValid = checkDigitErrors.length === 0 && failedChecks.length === 0;

    return {
      valid: failedChecks.length === 0 && !isExpired,
      format: parsed.format,
      documentCode: parsed.fields.documentCode ?? null,
      issuingState: issuingRaw,
      lastName: parsed.fields.lastName ?? null,
      firstName: parsed.fields.firstName ?? null,
      documentNumber: parsed.fields.documentNumber ?? null,
      optionalData: (['personalNumber', 'optional', 'optional1', 'optional2'] as const)
        .map((field) => (parsed.fields[field] ?? '').replace(/</g, ''))
        .filter((value) => value.length > 0),
      nationality: nationalityRaw,
      birthDate,
      expirationDate,
      sex: parsed.fields.sex ?? null,
      isExpired,
      isSpecimen,
      checkDigitsValid,
      failedFields: failedChecks.map((d) => d.field ?? 'unknown'),
      warnings,
      rawLines,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to parse MRZ lines';
    return {
      valid: false,
      format: 'unknown',
      documentCode: null,
      issuingState: null,
      lastName: null,
      firstName: null,
      documentNumber: null,
      optionalData: [],
      nationality: null,
      birthDate: null,
      expirationDate: null,
      sex: null,
      isExpired: false,
      isSpecimen: false,
      checkDigitsValid: false,
      failedFields: ['format'],
      warnings: [message],
      rawLines,
    };
  }
}

export const ICAO_SPECIMEN_MRZ_TD3 = [
  'P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<',
  'L898902C36UTO7408122F3004157ZE184226B<<<<<16',
] as const;

function normalizeMrzName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** The application fields a document is compared with, named as in `PersonProfile`. */
export const DOCUMENT_PROFILE_FIELDS = [
  'fullName',
  'dateOfBirth',
  'nationality',
  'idCountry',
  'idNumber',
] as const;
export type MrzProfileField = (typeof DOCUMENT_PROFILE_FIELDS)[number];

/** One application field set against what the document says, as a reviewer reads it. */
export interface FieldComparison {
  field: MrzProfileField;
  inApplication: string;
  onDocument: string;
  matches: boolean;
}

export interface MrzProfileCrossCheck {
  matched: boolean;
  mismatches: string[];
  /** The application field behind each entry of `mismatches`, in the same order. */
  mismatchedFields: MrzProfileField[];
  /** Every field that both the application and the document have, matching or not. */
  comparisons: FieldComparison[];
}

/** Germany writes its ICAO code as a single `D` in the MRZ. */
const icaoCountry = (code: string): string => code.toUpperCase().replace(/<+$/, '');

export function crossCheckMrzAgainstProfile(
  mrzResult: MrzValidationResult,
  declared: Partial<Record<MrzProfileField, string>>,
): MrzProfileCrossCheck {
  const found: Array<{ field: MrzProfileField; message: string }> = [];
  const comparisons: FieldComparison[] = [];
  const compare = (
    field: MrzProfileField,
    inApplication: string,
    onDocument: string,
    mismatch: string | null,
  ) => {
    comparisons.push({ field, inApplication, onDocument, matches: mismatch === null });
    if (mismatch !== null) found.push({ field, message: mismatch });
  };

  if (declared.fullName && (mrzResult.firstName || mrzResult.lastName)) {
    const declaredTokens = new Set(normalizeMrzName(declared.fullName).split(' ').filter(Boolean));
    const mrzName = normalizeMrzName(`${mrzResult.firstName ?? ''} ${mrzResult.lastName ?? ''}`);
    const mrzTokens = mrzName.split(' ').filter(Boolean);
    const matchedTokens = mrzTokens.filter((token) => declaredTokens.has(token));
    const missingSurname = normalizeMrzName(mrzResult.lastName ?? '')
      .split(' ')
      .filter(Boolean)
      .some((token) => !declaredTokens.has(token));
    const differs =
      missingSurname || (mrzTokens.length > 0 && matchedTokens.length < Math.min(2, mrzTokens.length));
    compare(
      'fullName',
      declared.fullName,
      mrzName,
      differs ? `Declared name does not match MRZ name (${mrzName})` : null,
    );
  }

  if (declared.dateOfBirth && mrzResult.birthDate) {
    compare(
      'dateOfBirth',
      declared.dateOfBirth,
      mrzResult.birthDate,
      declared.dateOfBirth !== mrzResult.birthDate
        ? `Declared date of birth (${declared.dateOfBirth}) differs from MRZ (${mrzResult.birthDate})`
        : null,
    );
  }

  if (declared.nationality && mrzResult.nationality) {
    const a = icaoCountry(declared.nationality);
    const b = icaoCountry(mrzResult.nationality);
    const differs = !(sameCountry(a, b) ?? a === b);
    compare(
      'nationality',
      declared.nationality,
      b,
      differs ? `Declared nationality (${a}) differs from MRZ (${b})` : null,
    );
  }

  if (declared.idCountry && mrzResult.issuingState) {
    const expected = icaoCountry(declared.idCountry);
    const issuer = icaoCountry(mrzResult.issuingState);
    compare(
      'idCountry',
      declared.idCountry,
      issuer,
      !(sameCountry(expected, issuer) ?? expected === issuer)
        ? `Expected a document issued by ${expected}, but the MRZ shows ${issuer}`
        : null,
    );
  }

  // The number given may be the document's own number or a national ID number in its optional data.
  const declaredNumber = declared.idNumber?.replace(/[\s-]/g, '').toUpperCase();
  if (declaredNumber && mrzResult.documentNumber) {
    const onDocument = new Set([mrzResult.documentNumber, ...mrzResult.optionalData]).has(declaredNumber);
    compare(
      'idNumber',
      declared.idNumber ?? declaredNumber,
      onDocument ? declaredNumber : mrzResult.documentNumber,
      onDocument
        ? null
        : 'The ID number given matches neither the document number nor any number in its MRZ.',
    );
  }

  return {
    matched: found.length === 0,
    mismatches: found.map((f) => f.message),
    mismatchedFields: found.map((f) => f.field),
    comparisons,
  };
}
