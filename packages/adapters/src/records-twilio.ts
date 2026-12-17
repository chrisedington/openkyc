import { z } from 'zod';
import type { RecordAddress } from '@openkyc/core';
import type {
  AdapterDescriptor,
  RecordCheckAdapter,
  RecordCheckAnswer,
  RecordCheckRequest,
  RecordFieldMatch,
} from './contracts.ts';
import { safeFetch, type FetchLike } from './http.ts';
import { outcomeOf } from './record-compare.ts';

/** Twilio Lookup's phone number endpoint. Fixed: a workspace never chooses where its people's details go. */
export const TWILIO_LOOKUP_URL = 'https://lookups.twilio.com/v2/PhoneNumbers/';

/** Each country's calling code, so a number from elsewhere is not sent to another country's carriers. */
const CALLING_CODES: Record<string, string> = {
  USA: '1',
  CAN: '1',
  GBR: '44',
  DEU: '49',
  FRA: '33',
  ITA: '39',
  ESP: '34',
  NLD: '31',
};

const Level = z.enum(['exact_match', 'high_partial_match', 'partial_match', 'no_match', 'no_data_available']);
const level = Level.nullable().optional().catch(undefined);

const IdentityMatchSchema = z.object({
  identity_match: z
    .object({
      first_name_match: level,
      last_name_match: level,
      // Twilio's reference names this field both ways.
      address_lines_match: level,
      address_line_match: level,
      city_match: level,
      postal_code_match: level,
      date_of_birth_match: level,
      error_code: z.number().nullable().optional(),
    })
    .nullable(),
});

const LEVELS: Record<z.infer<typeof Level>, RecordFieldMatch | undefined> = {
  exact_match: 'full_match',
  high_partial_match: 'partial_match',
  partial_match: 'partial_match',
  no_match: 'no_match',
  no_data_available: undefined,
};

const fieldOf = (value: z.infer<typeof Level> | null | undefined) => (value ? LEVELS[value] : undefined);

/** The address as one result: every part compared matching, some, or none. */
function addressOf(
  street: RecordFieldMatch | undefined,
  city: RecordFieldMatch | undefined,
  postcode: RecordFieldMatch | undefined,
): RecordFieldMatch | undefined {
  const compared = [street, city, postcode].filter((p): p is RecordFieldMatch => p !== undefined);
  if (compared.length === 0) return undefined;
  if (compared.every((p) => p === 'no_match')) return 'no_match';
  return street && compared.every((p) => p === 'full_match') ? 'full_match' : 'partial_match';
}

function unavailable(serviceId: string, problem: string): RecordCheckAnswer {
  return { serviceId, outcome: 'unavailable', fields: {}, problem };
}

/**
 * Twilio Lookup's Identity Match: a person's details against what their mobile carrier holds for
 * their number. Twilio takes the details in the request's query string, as its API defines, and
 * answers only how each compared.
 */
export class TwilioIdentityMatchAdapter implements RecordCheckAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'twilio',
    family: 'identity_records',
    name: 'Twilio Identity Match',
    description: "Checks a person's details against their mobile carrier's records.",
    costTier: 'low_cost',
    requiresCredentials: true,
  };

  private readonly authorization: string;
  private readonly fetchImpl?: FetchLike;

  /** The key is an API key SID and its secret, or an account SID and auth token, as `SID:secret`. */
  constructor(options: { apiKey: string; fetchImpl?: FetchLike }) {
    this.authorization = `Basic ${Buffer.from(options.apiKey).toString('base64')}`;
    this.fetchImpl = options.fetchImpl;
  }

  async check(request: RecordCheckRequest): Promise<RecordCheckAnswer> {
    const { service, values } = request;
    const serviceId = service.id;
    const phone = typeof values.phone === 'string' ? values.phone.replace(/[\s().-]/g, '') : '';
    const code = CALLING_CODES[service.country];
    if (!/^\+[1-9]\d{6,14}$/.test(phone) || !code || !phone.startsWith(`+${code}`)) {
      return {
        serviceId,
        outcome: 'refused',
        fields: {},
        problem: "The phone number is not an international number from this check's country.",
      };
    }
    const query = new URLSearchParams({ Fields: 'identity_match' });
    const text = (field: string) =>
      typeof values[field as keyof typeof values] === 'string'
        ? (values[field as keyof typeof values] as string)
        : undefined;
    const first = text('first_name');
    const last = text('last_name');
    // The Netherlands' carriers hold a first initial only.
    if (first) query.set('FirstName', service.country === 'NLD' ? first.slice(0, 1) : first);
    if (last) query.set('LastName', last);
    const address = typeof values.address === 'object' ? (values.address as RecordAddress) : undefined;
    if (address) {
      query.set('AddressLine1', address.street_1);
      if (address.street_2) query.set('AddressLine2', address.street_2);
      query.set('City', address.city);
      if (address.region) query.set('State', address.region);
      if (address.postal_code)
        query.set('PostalCode', address.postal_code.replace(/\s+/g, service.country === 'NLD' ? '' : ' '));
      query.set('AddressCountryCode', address.country);
    }
    const dob = text('date_of_birth');
    if (dob) query.set('DateOfBirth', dob.replaceAll('-', ''));

    let res: Awaited<ReturnType<typeof safeFetch>>;
    try {
      res = await safeFetch(`${TWILIO_LOOKUP_URL}${encodeURIComponent(phone)}?${query}`, {
        method: 'GET',
        headers: { authorization: this.authorization, accept: 'application/json' },
        timeoutMs: 30_000,
        maxBytes: 256 * 1024,
        maxRedirects: 0,
        fetchImpl: this.fetchImpl,
      });
    } catch {
      return unavailable(serviceId, 'Twilio did not answer in time.');
    }
    if (res.status === 401) return unavailable(serviceId, 'Twilio refused the API key.');
    if (res.status === 403)
      return unavailable(
        serviceId,
        'Twilio has not approved the account for Identity Match in this country.',
      );
    if (res.status === 404)
      return {
        serviceId,
        outcome: 'refused',
        fields: {},
        problem: 'Twilio does not recognise the phone number.',
      };
    if (res.status === 429) return unavailable(serviceId, 'Twilio is limiting requests; try again later.');
    if (!res.ok) return unavailable(serviceId, `Twilio answered with an error (${res.status}).`);

    let body: unknown;
    try {
      body = JSON.parse(res.text);
    } catch {
      body = null;
    }
    const parsed = IdentityMatchSchema.safeParse(body);
    const match = parsed.success ? parsed.data.identity_match : null;
    if (!match) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields: {},
        problem: 'Twilio sent an answer OpenKYC could not read.',
      };
    }
    if (match.error_code === 60617) {
      return {
        serviceId,
        outcome: 'refused',
        fields: {},
        problem: 'Twilio needs a detail for this country that the case does not have.',
      };
    }
    if (match.error_code)
      return unavailable(serviceId, `Twilio could not run the check (error ${match.error_code}).`);

    const fields: Partial<Record<string, RecordFieldMatch>> = {};
    const put = (field: string, value: RecordFieldMatch | undefined) => {
      if (value) fields[field] = value;
    };
    put('first_name', fieldOf(match.first_name_match));
    put('last_name', fieldOf(match.last_name_match));
    put(
      'address',
      addressOf(
        fieldOf(match.address_lines_match ?? match.address_line_match),
        fieldOf(match.city_match),
        fieldOf(match.postal_code_match),
      ),
    );
    put('date_of_birth', fieldOf(match.date_of_birth_match));
    if (!fields['last_name']) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields,
        problem: 'The carrier holds no name to compare for this number.',
      };
    }
    const outcome = outcomeOf(fields, ['last_name', 'date_of_birth']);
    if (outcome === 'match' && Object.keys(fields).length === 1) {
      return {
        serviceId,
        outcome: 'inconclusive',
        fields,
        problem: 'The carrier could compare only the surname for this number.',
      };
    }
    return { serviceId, outcome, fields };
  }
}
