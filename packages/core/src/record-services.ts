import type { RecordBasis, RecordField, RecordService, RecordSourceKind } from './record-checks.ts';

const FIELDS: ReadonlySet<string> = new Set<RecordField>([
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
]);
const KINDS: ReadonlySet<string> = new Set<RecordSourceKind>([
  'civil_register',
  'tax_register',
  'passport_register',
  'immigration',
  'credit_bureau',
  'address_records',
  'phone_records',
  'electoral_roll',
  'payroll',
]);
const BASES: ReadonlySet<string> = new Set<RecordBasis>(['identity', 'residence', 'either']);

const isField = (f: string): f is RecordField => FIELDS.has(f);

function fieldList(text: string, row: string): RecordField[] {
  const fields = text.split(' ').filter(Boolean);
  const bad = fields.find((f) => !isField(f));
  if (bad) throw new Error(`Unknown record field ${bad} in ${row}`);
  return fields.filter(isField);
}

/** Reads the table below: a row that names an unknown field, kind or basis stops the server starting. */
export function parseServiceRows(rows: readonly string[]): RecordService[] {
  return rows.map((row) => {
    const [id = '', name = '', kind = '', basis = '', required = '', optional = '', consent] = row
      .split('|')
      .map((cell) => cell.trim());
    if (!/^[a-z]{3}_[a-z0-9_]+$/.test(id) || !name || !KINDS.has(kind) || !BASES.has(basis)) {
      throw new Error(`Bad record service row: ${row}`);
    }
    return {
      id,
      country: id.slice(0, 3).toUpperCase(),
      name,
      kind: kind as RecordSourceKind,
      basis: basis as RecordBasis,
      required: fieldList(required, row),
      optional: fieldList(optional, row),
      consent: consent === 'consent',
    };
  });
}

/**
 * Didit's database validation checks that compare a person's details with a record, from its
 * published service catalogue (docs.didit.me, database validation, supported countries). Left out:
 * checks that need a selfie, fingerprints, a bank account, a vehicle or a field the server does not
 * read; company look-ups; screening lists; and death checks, whose answer a stateless request
 * cannot tell apart from a mismatch.
 *
 * Each row: id | name | kind of record | whose country | required fields | optional fields | consent.
 * The country is the id's first three letters. `identity` checks the country that issued the
 * person's document; `residence` the country they live in.
 */
export const DIDIT_SERVICE_ROWS: readonly string[] = [
  'arg_citizens | Citizen records (AFIP) | tax_register | identity | first_name last_name date_of_birth document_number | ',
  'arg_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth document_number | ',
  'arg_renaper_data | National register (RENAPER) | civil_register | identity | document_number gender | first_name last_name date_of_birth',
  'aus_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address | phone email | consent',
  'aus_electoral_roll | Electoral roll | electoral_roll | residence | first_name last_name date_of_birth address |  | consent',
  'aus_superannuation_payroll | Superannuation and payroll | payroll | residence | first_name last_name date_of_birth | address | consent',
  'aus_vevo | Visa entitlement (VEVO) | immigration | residence | first_name last_name date_of_birth passport_number passport_issue_country |  | consent',
  'aut_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'bra_cpf | CPF status (Receita Federal) | tax_register | identity | tax_number date_of_birth | first_name last_name',
  'bra_residential | Address records | address_records | residence | first_name last_name date_of_birth address tax_number | ',
  'bra_tax_registration | Tax registration | tax_register | identity | first_name last_name date_of_birth tax_number | ',
  'can_credit_bureau_2_non_fintrac | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'can_credit_bureau_fintrac | Credit bureau (FINTRAC method) | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'can_residential | Address records | address_records | residence | first_name last_name address phone | date_of_birth | consent',
  'che_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'chl_rut | RUT (Registro Civil) | civil_register | identity | personal_number | first_name last_name date_of_birth',
  'chn_national_id | National ID | civil_register | identity | full_name date_of_birth national_id |  | consent',
  'chn_passport_verification | Passport | passport_register | identity | full_name date_of_birth national_id passport_number |  | consent',
  'col_migracion | Foreign resident status (Migración Colombia) | immigration | residence | personal_number date_of_birth nationality | first_name last_name',
  'cri_cedula | Cédula (Tribunal Supremo de Elecciones) | civil_register | identity | personal_number | first_name last_name',
  'deu_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'deu_phone_2 | Phone records | phone_records | residence | first_name last_name address phone | date_of_birth',
  'dnk_consumer_2 | Consumer records | address_records | residence | first_name last_name date_of_birth | address phone email',
  'dnk_national_id | National ID | civil_register | identity | first_name last_name date_of_birth national_id | address',
  'dom_cedula | Cédula (Junta Central Electoral) | civil_register | identity | personal_number | ',
  'ecu_cedula | Cédula (Registro Civil) | civil_register | identity | personal_number | first_name last_name',
  'esp_dni | DNI or NIE (Dirección General de la Policía) | civil_register | either | first_name last_name date_of_birth address | national_id phone | consent',
  'fin_consumer_2 | Consumer records | address_records | residence | first_name last_name date_of_birth | address phone email',
  'fin_national_id | National ID | civil_register | identity | first_name last_name date_of_birth national_id | address | consent',
  'fra_phone | Phone records | phone_records | residence | first_name last_name phone | date_of_birth address',
  'fra_residential | Address records | address_records | residence | first_name last_name date_of_birth address | ',
  'fra_utility | Utility records | address_records | residence | first_name last_name date_of_birth address | ',
  'gbr_kingdom_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name date_of_birth address |  | consent',
  'gbr_kingdom_financial_services | Financial services records | credit_bureau | residence | first_name last_name date_of_birth address | phone',
  'gbr_kingdom_phone_2 | Phone records | phone_records | residence | first_name last_name address phone | date_of_birth',
  'gbr_kingdom_residential | Address records | address_records | residence | first_name last_name address | date_of_birth phone',
  'gtm_dpi | DPI (SAT) | tax_register | identity | document_number date_of_birth | first_name last_name',
  'idn_residential_identity_card | Residential identity card | civil_register | identity | full_name date_of_birth national_id address | gender | consent',
  'ita_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name address tax_number | date_of_birth',
  'ita_residential | Address records | address_records | residence | first_name last_name date_of_birth address | ',
  'ken_national_id | National ID (National Registration Bureau) | civil_register | identity | first_name last_name date_of_birth national_id | ',
  'mex_curp | CURP (RENAPO) | civil_register | identity | personal_number | first_name last_name',
  'mys_national_id | National ID | civil_register | identity | full_name date_of_birth national_id | address phone | consent',
  'nga_national_id | National ID (NIMC) | civil_register | identity | first_name last_name national_id | date_of_birth',
  'nga_passport | Passport (NIS) | passport_register | identity | passport_number last_name date_of_birth | first_name',
  'nld_residential | Address records | address_records | residence | first_name last_name date_of_birth address | national_id',
  'nor_residential | Address records | address_records | residence | first_name last_name date_of_birth address | email',
  'nzl_new_zealand_births | Births register (DIA) | civil_register | identity | first_name last_name date_of_birth |  | consent',
  'nzl_new_zealand_citizenship | Citizenship register (DIA) | civil_register | identity | first_name last_name date_of_birth |  | consent',
  'nzl_new_zealand_passport | Passport (DIA) | passport_register | identity | first_name last_name date_of_birth passport_number passport_expiration_date |  | consent',
  'per_dni | DNI (RENIEC) | civil_register | identity | personal_number | first_name last_name',
  'per_tax_registration | Tax registration (SUNAT) | tax_register | identity | first_name last_name date_of_birth personal_number | ',
  'phl_residential | Address records | address_records | residence | first_name last_name date_of_birth | address | consent',
  'pry_cedula | Cédula (Registro del Estado Civil) | civil_register | identity | document_number | first_name last_name',
  'sgp_credit_bureau | Credit bureau | credit_bureau | residence | full_name date_of_birth address national_id |  | consent',
  'sgp_utility | Utility records | address_records | residence | first_name last_name address | date_of_birth phone',
  'swe_national_id | National ID | civil_register | identity | first_name last_name date_of_birth national_id | address',
  'swe_phone | Phone records | phone_records | residence | first_name last_name address phone | date_of_birth national_id',
  'tha_national_id | National ID | civil_register | identity | first_name last_name date_of_birth national_id | address | consent',
  'usa_states_credit_bureau | Credit bureau | credit_bureau | residence | first_name last_name address | date_of_birth phone email',
  'usa_states_financial_services | Financial services records | credit_bureau | residence | first_name last_name date_of_birth | address phone email',
  'usa_states_phone_2 | Phone records | phone_records | residence | first_name last_name address phone | date_of_birth',
  'usa_states_residential | Address records | address_records | residence | first_name last_name date_of_birth address | phone email',
  'ven_cedula | Cédula (CNE) | civil_register | identity | document_number | first_name last_name',
  'zaf_africa_national_id | National ID (Home Affairs) | civil_register | identity | first_name last_name date_of_birth national_id | ',
  'zmb_national_id | NRC (Zambia Revenue Authority) | tax_register | identity | national_id first_name last_name | ',
];

/**
 * VerifyNow's South African ID checks against the Department of Home Affairs (verifynow.co.za, API
 * reference). It is sent only the ID number; it answers with the names and date of birth on record,
 * which the server compares with the case's and does not keep. The real-time check also says
 * whether Home Affairs lists the holder as deceased and whether the ID is blocked.
 */
/**
 * Twilio Lookup's Identity Match, which compares a person's details with what their mobile carrier
 * holds for their number (twilio.com, Lookup v2, Identity Match). The country is the phone number's.
 * Each country's required details follow Twilio's page; Brazil, which needs its own address format,
 * is left out.
 */
export const TWILIO_SERVICE_ROWS: readonly string[] = [
  'usa_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone | address date_of_birth',
  'can_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone | address date_of_birth',
  'gbr_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone address | date_of_birth',
  'deu_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone address | date_of_birth',
  'fra_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone | address date_of_birth',
  'ita_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone address | date_of_birth',
  'esp_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone | address date_of_birth',
  'nld_identity_match | Mobile carrier records | phone_records | residence | first_name last_name phone | address date_of_birth',
];

export const VERIFYNOW_SERVICE_ROWS: readonly string[] = [
  'zaf_said_verification | ID verification (Home Affairs) | civil_register | identity | national_id last_name | first_name date_of_birth',
  'zaf_home_affairs_real_time | Real-time Home Affairs check, with deceased status | civil_register | identity | national_id last_name | first_name date_of_birth',
];
