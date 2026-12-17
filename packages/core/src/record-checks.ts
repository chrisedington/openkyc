import { z } from 'zod';
import {
  DIDIT_SERVICE_ROWS,
  parseServiceRows,
  TWILIO_SERVICE_ROWS,
  VERIFYNOW_SERVICE_ROWS,
} from './record-services.ts';

/**
 * The details a record check can send, by the name the record service uses. Each comes from what
 * the server read off the identity document where it read it, and from the application otherwise.
 */
export const RECORD_FIELDS = [
  'first_name',
  'last_name',
  'full_name',
  'date_of_birth',
  'gender',
  'nationality',
  'address',
  'phone',
  'email',
  'national_id',
  'personal_number',
  'document_number',
  'tax_number',
  'passport_number',
  'passport_issue_country',
  'passport_expiration_date',
] as const;
export type RecordField = (typeof RECORD_FIELDS)[number];

/** The fields that carry the person's own national number, whatever the register calls it. */
export const IDENTIFIER_FIELDS: ReadonlySet<RecordField> = new Set([
  'national_id',
  'personal_number',
  'document_number',
  'tax_number',
]);

/**
 * Whose country a check belongs to. A civil register answers for the country that issued the
 * person's identity; a credit bureau or an address file answers for the country they live in.
 */
export type RecordBasis = 'identity' | 'residence' | 'either';

/** The kind of record a check compares with, in a reviewer's words. */
export type RecordSourceKind =
  | 'civil_register'
  | 'tax_register'
  | 'passport_register'
  | 'immigration'
  | 'credit_bureau'
  | 'address_records'
  | 'phone_records'
  | 'electoral_roll'
  | 'payroll';

export const RECORD_SOURCE_KIND_LABELS: Readonly<Record<RecordSourceKind, string>> = {
  civil_register: 'Government ID register',
  tax_register: 'Tax register',
  passport_register: 'Passport register',
  immigration: 'Immigration records',
  credit_bureau: 'Credit bureau',
  address_records: 'Address records',
  phone_records: 'Phone records',
  electoral_roll: 'Electoral roll',
  payroll: 'Payroll records',
};

/** One check a record provider offers, which a workspace turns on by itself. */
export interface RecordService {
  /** The provider's own id for the check. */
  id: string;
  /** ISO 3166-1 alpha-3, as the provider names the country. */
  country: string;
  name: string;
  kind: RecordSourceKind;
  basis: RecordBasis;
  required: readonly RecordField[];
  optional: readonly RecordField[];
  /** The provider asks for the person's consent to be stated with the request. */
  consent: boolean;
}

export const DIDIT_RECORD_SERVICES: readonly RecordService[] = parseServiceRows(DIDIT_SERVICE_ROWS);
export const VERIFYNOW_RECORD_SERVICES: readonly RecordService[] = parseServiceRows(VERIFYNOW_SERVICE_ROWS);
export const TWILIO_RECORD_SERVICES: readonly RecordService[] = parseServiceRows(TWILIO_SERVICE_ROWS);

export const diditRecordService = (id: string): RecordService | undefined =>
  DIDIT_RECORD_SERVICES.find((s) => s.id === id);

/** The record providers OpenKYC can ask. */
export const RECORD_PROVIDERS = ['didit', 'verifynow', 'twilio'] as const;
export type RecordProvider = (typeof RECORD_PROVIDERS)[number];
export const isRecordProvider = (provider: string): provider is RecordProvider =>
  (RECORD_PROVIDERS as readonly string[]).includes(provider);

/** Each record provider's checks, in the order the Providers page lists them. */
export const RECORD_CATALOGUE: Readonly<Record<RecordProvider, readonly RecordService[]>> = {
  didit: DIDIT_RECORD_SERVICES,
  verifynow: VERIFYNOW_RECORD_SERVICES,
  twilio: TWILIO_RECORD_SERVICES,
};

export const recordService = (provider: RecordProvider, id: string): RecordService | undefined =>
  RECORD_CATALOGUE[provider].find((s) => s.id === id);

/** A record provider's settings: which of its checks the workspace turned on. Each is billed by itself. */
export function recordSettingsSchema(provider: RecordProvider) {
  const offered = new Set(RECORD_CATALOGUE[provider].map((s) => s.id));
  return z.strictObject(
    {
      services: z
        .array(z.string())
        .max(offered.size, 'Too many checks.')
        .refine((ids) => new Set(ids).size === ids.length, 'List each check once.')
        .refine((ids) => ids.every((id) => offered.has(id)), 'One of these checks is not offered.')
        .default([]),
    },
    { error: 'A record provider takes only the checks it runs.' },
  );
}

/** The checks a saved provider runs: the ones it lists that are still offered, in catalogue order. */
export function servicesTurnedOn(
  provider: RecordProvider,
  settings: Record<string, unknown>,
): RecordService[] {
  const parsed = recordSettingsSchema(provider).safeParse(settings);
  const ids = new Set(parsed.success ? parsed.data.services : []);
  return RECORD_CATALOGUE[provider].filter((s) => ids.has(s.id));
}
