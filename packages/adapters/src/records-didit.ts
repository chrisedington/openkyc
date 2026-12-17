import { z } from 'zod';
import type {
  AdapterDescriptor,
  RecordCheckAdapter,
  RecordCheckAnswer,
  RecordCheckRequest,
  RecordFieldMatch,
} from './contracts.ts';
import { safeFetch, type FetchLike } from './http.ts';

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
    errors: z.array(z.object({ service_id: z.string().optional(), code: z.string().optional() })).optional(),
  }),
});

/** The field names a refused request names as missing or malformed: names only, never values. */
const RefusalSchema = z.object({
  fields_required_by: z.record(z.string(), z.unknown()).optional(),
  invalid_fields_by_service: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

const OUTCOMES = {
  full_match: 'match',
  partial_match: 'partial_match',
  no_match: 'no_match',
} as const;

function fieldResults(validations: unknown): RecordCheckAnswer['fields'] {
  if (!validations || typeof validations !== 'object' || Array.isArray(validations)) return {};
  const fields: Record<string, RecordFieldMatch> = {};
  for (const [field, value] of Object.entries(validations)) {
    const parsed = FieldMatchSchema.safeParse(value);
    if (parsed.success) fields[field] = parsed.data;
  }
  return fields;
}

function refusalProblem(text: string): string {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  const parsed = RefusalSchema.safeParse(body);
  const named = parsed.success
    ? [
        ...Object.keys(parsed.data.fields_required_by ?? {}),
        ...Object.values(parsed.data.invalid_fields_by_service ?? {}).flatMap((fields) =>
          Object.keys(fields),
        ),
      ]
    : [];
  const fields = [...new Set(named)].filter((f) => /^[a-z_]{1,40}$/.test(f));
  return fields.length > 0
    ? `Didit refused the details as sent: ${fields.join(', ').replaceAll('_', ' ')}.`
    : 'Didit refused the details as sent.';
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

    if (res.status === 400)
      return { serviceId, outcome: 'refused', fields: {}, problem: refusalProblem(res.text) };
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
    const fields = fieldResults(result.validations);
    const matchType = result.match_type ?? null;
    return {
      serviceId,
      outcome: matchType ? OUTCOMES[matchType] : 'inconclusive',
      fields,
      ...(reference ? { reference } : {}),
    };
  }
}
