import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recordService, type RecordService } from '@openkyc/core';
import { TWILIO_LOOKUP_URL, TwilioIdentityMatchAdapter, type FetchLike } from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/twilio/${name}`, import.meta.url), 'utf8');
const uk = recordService('twilio', 'gbr_identity_match') as RecordService;
const nl = recordService('twilio', 'nld_identity_match') as RecordService;

function answering(status: number, body: string) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    sent.push({ url, init });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  };
  return { sent, fetchImpl };
}

// Invented details only; +44 7700 900xxx is a range set aside for drama and testing.
const values = {
  first_name: 'Anna',
  last_name: 'Eriksson',
  phone: '+44 7700 900123',
  date_of_birth: '1984-03-12',
  address: { street_1: '1 Test Street', city: 'Testville', postal_code: 'TE1 1ST', country: 'GB' },
};

const KEY = `SK${'0'.repeat(32)}:secret`;

const check = async (status: number, body: string, service = uk, over: Record<string, unknown> = {}) => {
  const { sent, fetchImpl } = answering(status, body);
  const answer = await new TwilioIdentityMatchAdapter({ apiKey: KEY, fetchImpl }).check({
    service,
    values: { ...values, ...over },
    consent: true,
    idempotencyKey: 'unused',
  });
  return { answer, sent };
};

describe('Twilio Identity Match', () => {
  it('asks about the number, with the details Twilio compares, signed with the key', async () => {
    const { sent } = await check(200, fixture('match.json'));
    const [{ url, init }] = sent as [{ url: string; init: RequestInit }];
    const asked = new URL(url);
    expect(`${asked.origin}${asked.pathname}`).toBe(`${TWILIO_LOOKUP_URL}%2B447700900123`);
    expect(Object.fromEntries(asked.searchParams)).toEqual({
      Fields: 'identity_match',
      FirstName: 'Anna',
      LastName: 'Eriksson',
      AddressLine1: '1 Test Street',
      City: 'Testville',
      PostalCode: 'TE1 1ST',
      AddressCountryCode: 'GB',
      DateOfBirth: '19840312',
    });
    expect(init.headers).toMatchObject({ authorization: `Basic ${Buffer.from(KEY).toString('base64')}` });
    expect(init.method).toBe('GET');
  });

  it("sends the Netherlands' carriers a first initial and a postcode without its space", async () => {
    const { sent } = await check(200, fixture('match.json'), nl, {
      phone: '+31 6 00000000',
      address: { street_1: 'Teststraat 1', city: 'Proefdorp', postal_code: '1234 AB', country: 'NL' },
    });
    const asked = new URL(sent[0]?.url ?? '');
    expect(asked.searchParams.get('FirstName')).toBe('A');
    expect(asked.searchParams.get('PostalCode')).toBe('1234AB');
  });

  it('never sends a number from another country to this country’s carriers', async () => {
    const { answer, sent } = await check(200, fixture('match.json'), uk, { phone: '+1 202 555 0123' });
    expect(sent).toHaveLength(0);
    expect(answer.outcome).toBe('refused');
    expect((await check(200, '{}', uk, { phone: '07700 900123' })).answer.outcome).toBe('refused');
  });

  it('passes only an exact match, and reads either spelling of the address field', async () => {
    expect((await check(200, fixture('match.json'))).answer).toEqual({
      serviceId: 'gbr_identity_match',
      outcome: 'match',
      fields: {
        first_name: 'full_match',
        last_name: 'full_match',
        address: 'full_match',
        date_of_birth: 'full_match',
      },
    });
    const partial = (await check(200, fixture('partial.json'))).answer;
    expect(partial.outcome).toBe('partial_match');
    expect(partial.fields).toEqual({
      first_name: 'partial_match',
      last_name: 'full_match',
      address: 'partial_match',
    });
  });

  it('goes to a person when the carrier holds no name, and says when a detail was missing', async () => {
    expect((await check(200, fixture('no-name.json'))).answer).toMatchObject({ outcome: 'inconclusive' });
    expect((await check(200, fixture('missing-param.json'))).answer).toMatchObject({ outcome: 'refused' });
  });

  it('does not pass when the carrier can compare only a surname or a city', async () => {
    const sparse = {
      identity_match: {
        first_name_match: 'no_data_available',
        last_name_match: 'exact_match',
        address_line_match: 'no_data_available',
        city_match: 'no_data_available',
        postal_code_match: 'no_data_available',
        date_of_birth_match: 'no_data_available',
        error_code: null,
      },
    };
    expect((await check(200, JSON.stringify(sparse))).answer).toMatchObject({
      outcome: 'inconclusive',
      fields: { last_name: 'full_match' },
    });
    const mismatch = { identity_match: { ...sparse.identity_match, last_name_match: 'no_match' } };
    expect((await check(200, JSON.stringify(mismatch))).answer).toMatchObject({
      outcome: 'no_match',
      fields: { last_name: 'no_match' },
    });
    sparse.identity_match.city_match = 'exact_match';
    expect((await check(200, JSON.stringify(sparse))).answer).toMatchObject({
      outcome: 'partial_match',
      fields: { last_name: 'full_match', address: 'partial_match' },
    });
  });

  it('turns a refused key, a country not approved, a rate limit and an outage into no pass', async () => {
    expect((await check(401, '{}')).answer.problem).toBe('Twilio refused the API key.');
    expect((await check(403, '{}')).answer.problem).toMatch(/not approved/);
    expect((await check(429, '{}')).answer.outcome).toBe('unavailable');
    expect((await check(500, '{}')).answer.outcome).toBe('unavailable');
    expect((await check(200, 'nope')).answer.outcome).toBe('inconclusive');
  });
});
