import { z } from 'zod';
import type {
  AdapterDescriptor,
  RecordCheckAdapter,
  RecordCheckAnswer,
  RecordCheckRequest,
  RecordFieldMatch,
} from './contracts.ts';
import { safeFetch, type FetchLike } from './http.ts';
import { compareDate, compareName, compareSurname, outcomeOf } from './record-compare.ts';

/** VerifyNow's verification endpoint. Fixed: a workspace never chooses where its people's details go. */
export const VERIFYNOW_VERIFY_URL = 'https://www.verifynow.co.za/api/external/verify';

/** Each check's report type, and where its answer holds the record. */
const REPORTS: Record<string, 'said_verification' | 'home_affairs_real_time_idv'> = {
  zaf_said_verification: 'said_verification',
  zaf_home_affairs_real_time: 'home_affairs_real_time_idv',
};

const text = z.string().optional().catch(undefined);

/** The basic ID check's record, under `realTimeResults.Verification`. */
const SaidSchema = z.object({
  results: z.object({
    said_verification: z.object({
      realTimeResults: z.object({
        Verification: z.object({
          Names: text,
          Firstnames: text,
          Surname: text,
          Lastname: text,
          IDValid: z.boolean().optional().catch(undefined),
          DeceasedStatus: text,
          DateOfDeath: text,
          Dob: text,
        }),
        // "ID Number Valid" where the record carries no IDValid of its own.
        Status: text,
        TransactionID: text,
      }),
    }),
  }),
});

/** The real-time check's record, under `realTimeResults`. */
const RealTimeSchema = z.object({
  results: z.object({
    home_affairs_real_time_idv: z.object({
      realTimeResults: z.object({
        idnoMatchStatus: text,
        firstNames: text,
        surName: text,
        dob: text,
        deceasedStatus: text,
        deceasedDate: text,
        idBlocked: text,
      }),
      transaction_id: text,
    }),
  }),
});

interface HomeAffairsRecord {
  /** Null: the answer does not say whether Home Affairs holds the number as valid. */
  idValid: boolean | null;
  firstNames?: string;
  surname?: string;
  dateOfBirth?: string;
  deceased: boolean;
  /** The record gives a date of death but calls the holder alive. */
  deathConflict: boolean;
  blocked: boolean;
  reference?: string;
}

const isDeceased = (status: string | undefined) => /deceased|dead/i.test(status ?? '');
/** A status that says deceased, or a date of death beside one that does not. */
function deathOf(status: string | undefined, date: string | undefined) {
  const deceased = isDeceased(status);
  return { deceased, deathConflict: !deceased && Boolean(date?.trim()) };
}

/**
 * Validity from the record's own flag first; failing that, from its status, read only as the exact
 * words VerifyNow documents. Any other wording is unknown, so it never counts as valid.
 */
function validityOf(flag: boolean | undefined, status: string | undefined): boolean | null {
  if (flag !== undefined) return flag;
  if (/^\s*ID Number Valid\s*$/i.test(status ?? '')) return true;
  if (/^\s*ID Number (Invalid|Not Valid)\s*$/i.test(status ?? '')) return false;
  return null;
}

function recordOf(report: (typeof REPORTS)[string], body: unknown): HomeAffairsRecord | null {
  if (report === 'said_verification') {
    const parsed = SaidSchema.safeParse(body);
    if (!parsed.success) return null;
    const { Verification: v, Status, TransactionID } = parsed.data.results.said_verification.realTimeResults;
    return {
      idValid: validityOf(v.IDValid, Status),
      firstNames: v.Firstnames ?? v.Names,
      surname: v.Surname ?? v.Lastname,
      dateOfBirth: v.Dob,
      ...deathOf(v.DeceasedStatus, v.DateOfDeath),
      blocked: false,
      reference: TransactionID,
    };
  }
  const parsed = RealTimeSchema.safeParse(body);
  if (!parsed.success) return null;
  const { realTimeResults: r, transaction_id } = parsed.data.results.home_affairs_real_time_idv;
  return {
    idValid: r.idnoMatchStatus ? /^matched$/i.test(r.idnoMatchStatus) : null,
    firstNames: r.firstNames,
    surname: r.surName,
    dateOfBirth: r.dob,
    ...deathOf(r.deceasedStatus, r.deceasedDate),
    blocked: /^(yes|y|true)$/i.test(r.idBlocked ?? ''),
    reference: transaction_id,
  };
}

function unavailable(serviceId: string, problem: string): RecordCheckAnswer {
  return { serviceId, outcome: 'unavailable', fields: {}, problem };
}

/**
 * VerifyNow's South African ID checks against Home Affairs. It is sent only the ID number and answers
 * with the record: the names and date of birth are compared here, and only how they compared is
 * kept. A holder Home Affairs lists as deceased, or an ID it has blocked, never passes.
 */
export class VerifyNowRecordsAdapter implements RecordCheckAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'verifynow',
    family: 'identity_records',
    name: 'VerifyNow (South Africa)',
    description: 'Checks a South African ID number against the Department of Home Affairs.',
    countries: ['ZA'],
    costTier: 'low_cost',
    requiresCredentials: true,
  };

  private readonly apiKey: string;
  private readonly fetchImpl?: FetchLike;

  constructor(options: { apiKey: string; fetchImpl?: FetchLike }) {
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl;
  }

  async check(request: RecordCheckRequest): Promise<RecordCheckAnswer> {
    const serviceId = request.service.id;
    const report = REPORTS[serviceId];
    const idNumber = request.values.national_id;
    if (!report || typeof idNumber !== 'string') {
      return {
        serviceId,
        outcome: 'refused',
        fields: {},
        problem: 'VerifyNow needs a South African ID number.',
      };
    }
    let res: Awaited<ReturnType<typeof safeFetch>>;
    try {
      res = await safeFetch(VERIFYNOW_VERIFY_URL, {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
          // VerifyNow takes 8 to 160 characters, and replays the stored answer for a repeat.
          'idempotency-key': request.idempotencyKey,
        },
        body: JSON.stringify({ reportType: report, idNumber, mode: 'production' }),
        timeoutMs: 60_000,
        maxBytes: 2 * 1024 * 1024,
        maxRedirects: 0,
        fetchImpl: this.fetchImpl,
      });
    } catch {
      return unavailable(serviceId, 'VerifyNow did not answer in time.');
    }
    if (res.status === 400) {
      return {
        serviceId,
        outcome: 'refused',
        fields: {},
        problem: 'VerifyNow refused the ID number as sent.',
      };
    }
    if (res.status === 401) return unavailable(serviceId, 'VerifyNow refused the API key.');
    if (res.status === 402) return unavailable(serviceId, 'The VerifyNow account has no credit left.');
    if (res.status === 404) {
      return {
        serviceId,
        outcome: 'no_match',
        fields: { identification_number: 'no_match' },
        problem: 'Home Affairs has no record of this ID number.',
      };
    }
    if (res.status === 429) return unavailable(serviceId, 'VerifyNow is limiting requests; try again later.');
    if (!res.ok) return unavailable(serviceId, `VerifyNow answered with an error (${res.status}).`);

    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      body = null;
    }
    if (body && typeof body === 'object' && 'code' in body && body.code === 'NO_RECORD_FOUND') {
      return {
        serviceId,
        outcome: 'no_match',
        fields: { identification_number: 'no_match' },
        problem: 'Home Affairs has no record of this ID number.',
      };
    }
    const record = recordOf(report, body);
    if (!record) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields: {},
        problem: 'VerifyNow sent an answer OpenKYC could not read.',
      };
    }
    const reference = record.reference ? { reference: record.reference } : {};
    if (record.idValid === null) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields: {},
        problem: 'VerifyNow did not say whether Home Affairs holds this ID number as valid.',
        ...reference,
      };
    }
    if (!record.idValid) {
      return {
        serviceId,
        outcome: 'no_match',
        fields: { identification_number: 'no_match' },
        problem: 'Home Affairs does not hold this ID number as valid.',
        ...reference,
      };
    }

    const fields: Record<string, RecordFieldMatch> = { identification_number: 'full_match' };
    const { last_name, first_name, date_of_birth } = request.values;
    if (typeof last_name === 'string' && record.surname)
      fields['last_name'] = compareSurname(last_name, record.surname);
    if (typeof first_name === 'string' && record.firstNames)
      fields['first_name'] = compareName(first_name, record.firstNames);
    if (typeof date_of_birth === 'string' && record.dateOfBirth) {
      fields['date_of_birth'] = compareDate(date_of_birth, record.dateOfBirth);
    }
    if (record.deceased) {
      return {
        serviceId,
        outcome: 'no_match',
        fields,
        problem: 'Home Affairs lists the holder of this ID number as deceased.',
        ...reference,
      };
    }
    // Alive by its status but with a date of death: a person reads the record rather than it passing.
    if (record.deathConflict) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields,
        problem: 'The Home Affairs record gives a date of death but does not list the holder as deceased.',
        ...reference,
      };
    }
    // The ID number alone shows only that the number exists: its holder's name must be compared too.
    if (!fields['last_name']) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields,
        problem: 'The Home Affairs record carried no surname to compare.',
        ...reference,
      };
    }
    if (record.blocked) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields,
        problem: 'Home Affairs has blocked this ID number.',
        ...reference,
      };
    }
    return { serviceId, outcome: outcomeOf(fields, ['last_name', 'date_of_birth']), fields, ...reference };
  }
}
