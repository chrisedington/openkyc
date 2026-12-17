import { alpha3Code, countryCode } from './countries.ts';
import { parseZaIdNumber } from './za-id.ts';
import { IDENTIFIER_FIELDS, type RecordField, type RecordService } from './record-checks.ts';
import type { PersonProfile } from './types.ts';

/**
 * What the server read off the identity document, kept only when the read can be trusted: an MRZ
 * whose check digits add up, or a South African ID number whose own date and check digit are valid.
 */
export interface DocumentIdentity {
  /** ISO 3166-1 alpha-3 of the issuing country, as the MRZ names it. */
  country?: string;
  passport: boolean;
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
  sex?: 'M' | 'F';
  nationality?: string;
  documentNumber?: string;
  expiryDate?: string;
  /** The person's national number, from a barcode or an MRZ field that carries one. */
  nationalNumber?: string;
}

export interface RecordSubject {
  document?: DocumentIdentity;
  person?: PersonProfile;
}

/** A postal address as record services take it. The country is the two-letter code. */
export interface RecordAddress {
  street_1: string;
  street_2?: string;
  city: string;
  region?: string;
  postal_code?: string;
  country: string;
}

export type RecordFieldValue = string | RecordAddress;
export type RecordFieldSource = 'document' | 'application';

export interface ResolvedRecordFields {
  values: Partial<Record<RecordField, RecordFieldValue>>;
  /** Where each value came from: read on the server, or typed in the application. */
  from: Partial<Record<RecordField, RecordFieldSource>>;
  /** Required fields the case does not have. The check is not asked while any is missing. */
  missing: RecordField[];
}

/** The countries a subject's checks belong to, as two-letter codes. */
export function recordCountries(subject: RecordSubject): { identity?: string; residence?: string } {
  const identity =
    countryCode(subject.document?.country) ??
    countryCode(subject.person?.idCountry) ??
    countryCode(subject.person?.nationality);
  const residence = countryCode(subject.person?.address?.country);
  return { identity, residence };
}

/**
 * Whether a check belongs to this subject: its country is the one its kind of record answers for.
 * With no address, the country they live in is taken to be the one whose identity they hold, so a
 * credit or address check there is planned, and then not asked for want of the address.
 */
export function serviceApplies(service: RecordService, subject: RecordSubject): boolean {
  const country = countryCode(service.country);
  if (!country) return false;
  const { identity, residence } = recordCountries(subject);
  if (service.basis === 'identity') return identity === country;
  if (service.basis === 'residence') return (residence ?? identity) === country;
  return identity === country || residence === country;
}

/** Countries whose people give their tax number as their ID number, so a typed one may be sent as either. */
const TAX_ID_COUNTRIES: ReadonlySet<string> = new Set(['BRA']);

/**
 * The ID number the applicant typed, when it can stand for their national number: not the number of
 * the passport the server read, and for South Africa only a number whose own check digit is valid.
 */
function typedNationalNumber(service: RecordService, subject: RecordSubject): string | undefined {
  const typed = nonEmpty(subject.person?.idNumber)?.replace(/\s+/g, '');
  if (!typed) return undefined;
  const doc = subject.document;
  if (doc?.passport && doc.documentNumber && doc.documentNumber.replace(/\s+/g, '') === typed)
    return undefined;
  if (service.country === 'ZAF' && !parseZaIdNumber(typed).valid) return undefined;
  return typed;
}

function splitName(fullName: string): { first?: string; last?: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return {};
  return { first: parts.slice(0, -1).join(' '), last: parts.at(-1) };
}

const nonEmpty = (value: string | undefined | null): string | undefined =>
  value && value.trim() ? value.trim() : undefined;

/**
 * The details one check sends, each from the document where the server read it and from the
 * application otherwise. A national number is sent only to a register of the country whose identity
 * the person holds, since the application does not say which country's number it is otherwise.
 */
export function recordFields(service: RecordService, subject: RecordSubject): ResolvedRecordFields {
  const { document: doc, person } = subject;
  const typedName = person ? splitName(person.fullName) : {};
  const ownCountry = recordCountries(subject).identity === countryCode(service.country);
  const passport = doc?.passport ? doc : undefined;

  const candidates: Partial<Record<RecordField, [RecordFieldValue | undefined, RecordFieldSource]>> = {};
  const offer = (
    field: RecordField,
    fromDocument: RecordFieldValue | undefined,
    typed?: RecordFieldValue,
  ) => {
    if (fromDocument !== undefined) candidates[field] = [fromDocument, 'document'];
    else if (typed !== undefined) candidates[field] = [typed, 'application'];
  };

  const docFirst = nonEmpty(doc?.firstName);
  const docLast = nonEmpty(doc?.lastName);
  const docNames = docFirst && docLast;
  offer('first_name', docNames ? docFirst : undefined, typedName.first);
  offer('last_name', docNames ? docLast : undefined, typedName.last);
  offer('full_name', docNames ? `${docFirst} ${docLast}` : undefined, nonEmpty(person?.fullName));
  offer('date_of_birth', nonEmpty(doc?.dateOfBirth), nonEmpty(person?.dateOfBirth));
  offer('gender', doc?.sex);
  offer('nationality', alpha3Code(doc?.nationality), alpha3Code(person?.nationality));
  const address = person?.address;
  if (address) {
    offer('address', undefined, {
      street_1: address.line1,
      ...(address.line2 ? { street_2: address.line2 } : {}),
      city: address.city,
      ...(address.region ? { region: address.region } : {}),
      ...(address.postalCode ? { postal_code: address.postalCode } : {}),
      country: countryCode(address.country) ?? address.country,
    });
  }
  offer('phone', undefined, nonEmpty(person?.phone));
  offer('email', undefined, nonEmpty(person?.email));
  if (ownCountry) {
    const number = nonEmpty(doc?.nationalNumber);
    const typed = typedNationalNumber(service, subject);
    for (const field of IDENTIFIER_FIELDS)
      offer(
        field,
        number,
        field === 'tax_number' && !TAX_ID_COUNTRIES.has(service.country) ? undefined : typed,
      );
  }
  offer('passport_number', nonEmpty(passport?.documentNumber));
  offer('passport_issue_country', passport?.country);
  offer('passport_expiration_date', nonEmpty(passport?.expiryDate));

  const values: ResolvedRecordFields['values'] = {};
  const from: ResolvedRecordFields['from'] = {};
  for (const field of [...service.required, ...service.optional]) {
    const candidate = candidates[field];
    if (!candidate || candidate[0] === undefined) continue;
    values[field] = candidate[0];
    from[field] = candidate[1];
  }
  const missing = service.required.filter((field) => values[field] === undefined);
  // A check of where someone lives needs to know where that is, even where the address is optional.
  if (service.basis === 'residence' && !address && !missing.includes('address')) missing.push('address');
  return { values, from, missing };
}
