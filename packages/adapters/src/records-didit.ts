import { z } from 'zod';
import type {
  AdapterDescriptor,
  RecordCheckAdapter,
  RecordCheckAnswer,
  RecordCheckRequest,
  RecordFieldMatch,
} from './contracts.ts';
import { RECORD_FIELDS } from '@openkyc/core';
import { safeFetch, type FetchLike } from './http.ts';

const RECORD_FIELD_NAMES: ReadonlySet<string> = new Set(RECORD_FIELDS);

/** Didit's database validation endpoint. Fixed: a workspace never chooses where its people's details go. */
export const DIDIT_RECORDS_URL = 'https://verification.didit.me/v3/database-validation/';

const FieldMatchSchema = z.enum(['full_match', 'partial_match', 'no_match']);

const DiditAnswerSchema = z.object({
  request_id: z.string().optional(),
  database_validation: z.object({
    match_type: z.enum(['full_match', 'partial_match', 'no_match']).nullable().optional(),
    // A stateless request gets one merged map. Anything else is read as no field results.
    validations: z.unknown().optional(),
    services_used: z.array(z.string()).optional(),
    // A live answer's score is a fraction; a sandbox application always answers 100.
    match_score: z.number().optional(),
    warnings: z.array(z.object({ risk: z.string().optional(), log_type: z.string().optional() })).optional(),
    errors: z.array(z.object({ service_id: z.string().optional(), code: z.string().optional() })).optional(),
  }),
});

/** What a refused request says was wrong: field names and service ids only, never values. */
const RefusalSchema = z
  .object({
    services: z.unknown().optional(),
    requires_onboarding: z.unknown().optional(),
    services_requiring_consent: z.unknown().optional(),
    fields_required_by: z.record(z.string(), z.unknown()).optional(),
    any_field_required_by: z.record(z.string(), z.array(z.string())).optional(),
    invalid_fields_by_service: z.record(z.string(), z.unknown()).optional(),
  })
  .catchall(z.unknown());

const OUTCOMES = {
  full_match: 'match',
  partial_match: 'partial_match',
  no_match: 'no_match',
} as const;

const words = (code: string) => code.toLowerCase().replaceAll('_', ' ');
const isCode = (value: unknown): value is string => typeof value === 'string' && /^[a-z_]{1,40}$/.test(value);

function fieldResults(validations: unknown): RecordCheckAnswer['fields'] {
  if (!validations || typeof validations !== 'object' || Array.isArray(validations)) return {};
  const fields: Record<string, RecordFieldMatch> = {};
  for (const [field, value] of Object.entries(validations)) {
    const parsed = FieldMatchSchema.safeParse(value);
    if (parsed.success) fields[field] = parsed.data;
  }
  return fields;
}

/**
 * A refused request: either the account is not set up for the check, which no change to the case
 * mends, or the case's details were refused, named by field.
 */
function refusal(serviceId: string, text: string): RecordCheckAnswer {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const parsed = RefusalSchema.safeParse(body);
  if (!parsed.success)
    return { serviceId, outcome: 'refused', fields: {}, problem: 'Didit refused the details as sent.' };
  const refused = parsed.data;
  if (refused.requires_onboarding !== undefined || refused.services !== undefined) {
    return unavailable(
      serviceId,
      'Didit has not enabled this check for the account: ask Didit to turn it on, or turn it off here.',
    );
  }
  if (refused.services_requiring_consent !== undefined) {
    return unavailable(serviceId, "Didit needs the person's consent stated for this check, and it was not.");
  }
  const invalid = Object.values(refused.invalid_fields_by_service ?? {}).flatMap((value) =>
    Array.isArray(value) ? value : value && typeof value === 'object' ? Object.keys(value) : [],
  );
  const named = [
    ...Object.keys(refused.fields_required_by ?? {}),
    ...Object.values(refused.any_field_required_by ?? {}).flat(),
    ...invalid.filter(isCode).map((code) => code.replace(/_format$/, '')),
    // Field errors come keyed by the field itself.
    ...Object.keys(refused).filter((key) => RECORD_FIELD_NAMES.has(key)),
  ].filter(isCode);
  const fields = [...new Set(named.map(words))];
  return {
    serviceId,
    outcome: 'refused',
    fields: {},
    problem:
      fields.length > 0
        ? `Didit refused the details as sent: ${fields.join(', ')}.`
        : 'Didit refused the details as sent.',
  };
}

function unavailable(serviceId: string, problem: string, reference?: string): RecordCheckAnswer {
  return { serviceId, outcome: 'unavailable', fields: {}, problem, ...(reference ? { reference } : {}) };
}

/**
 * Didit's database validation, one check per request. Requests are stateless: Didit keeps no session
 * and sends back how each detail compared, not the record. Its own decision is not asked for and not
 * read; the outcome here comes from the comparison alone.
 */
export class DiditRecordsAdapter implements RecordCheckAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'didit',
    family: 'identity_records',
    name: 'Didit record checks',
    description: "Checks a person's details against government, credit, address and phone records.",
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
    const body = {
      issuing_state: request.service.country,
      services: [serviceId],
      ...request.values,
      ...(request.consent ? { consent: true } : {}),
      save_api_request: false,
      partial_match_action: 'NO_ACTION',
      no_match_action: 'NO_ACTION',
    };
    let res: Awaited<ReturnType<typeof safeFetch>>;
    try {
      res = await safeFetch(DIDIT_RECORDS_URL, {
        method: 'POST',
        headers: {
          'x-api-key': this.apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
          'idempotency-key': request.idempotencyKey,
        },
        body: JSON.stringify(body),
        // Registries can be slow; an answer dropped after Didit billed it is paid for and lost.
        timeoutMs: 60_000,
        maxBytes: 1024 * 1024,
        maxRedirects: 0,
        fetchImpl: this.fetchImpl,
      });
    } catch {
      return unavailable(serviceId, 'Didit did not answer in time.');
    }

    if (res.status === 400) return refusal(serviceId, res.text);
    if (res.status === 401) return unavailable(serviceId, 'Didit refused the API key.');
    if (res.status === 403) {
      return unavailable(
        serviceId,
        /credit/i.test(res.text)
          ? 'The Didit account has no credit left.'
          : 'Didit refused the request: the account may not have record checks unlocked.',
      );
    }
    if (res.status === 429) return unavailable(serviceId, 'Didit is limiting requests; try again later.');
    if (!res.ok) return unavailable(serviceId, `Didit answered with an error (${res.status}).`);

    let json: unknown;
    try {
      json = JSON.parse(res.text);
    } catch {
      json = null;
    }
    const parsed = DiditAnswerSchema.safeParse(json);
    if (!parsed.success) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields: {},
        problem: 'Didit sent an answer OpenKYC could not read.',
      };
    }
    const { request_id: reference, database_validation: result } = parsed.data;
    // A check missing from the ones that answered was not run and not billed.
    if (result.services_used && !result.services_used.includes(serviceId)) {
      const code = result.errors?.find((e) => e.service_id === serviceId)?.code;
      const known = code && /^[a-z_]{1,60}$/.test(code) ? ` (${code.replaceAll('_', ' ')})` : '';
      return unavailable(serviceId, `The record source did not answer${known}.`, reference);
    }
    // A sandbox application skips the registers and answers every request with a full match.
    if (result.match_score !== undefined && result.match_score > 1) {
      return unavailable(
        serviceId,
        'Didit answered from a sandbox application, which makes up its answers. Save a live key to check records.',
        reference,
      );
    }
    const fields = fieldResults(result.validations);
    const matchType = result.match_type ?? null;
    const outcome = matchType ? OUTCOMES[matchType] : 'inconclusive';
    // A full match can still carry a warning, such as a superseded document: a person reads it.
    const flagged = (result.warnings ?? [])
      .filter((w) => w.log_type !== 'information')
      .map((w) => w.risk)
      .filter((risk): risk is string => typeof risk === 'string' && /^[A-Z_]{1,60}$/.test(risk));
    if (outcome === 'match' && flagged.length > 0) {
      return {
        serviceId,
        outcome: flagged.some((risk) => risk.includes('PARTIAL_MATCH')) ? 'partial_match' : 'inconclusive',
        fields,
        problem: `Didit flagged the answer: ${[...new Set(flagged.map((r) => words(r.replace(/^DATABASE_VALIDATION_/, ''))))].join(', ')}.`,
        ...(reference ? { reference } : {}),
      };
    }
    return { serviceId, outcome, fields, ...(reference ? { reference } : {}) };
  }
}
