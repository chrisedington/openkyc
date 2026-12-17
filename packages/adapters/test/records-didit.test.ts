import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { diditRecordService, type RecordService } from '@openkyc/core';
import { DIDIT_RECORDS_URL, DiditRecordsAdapter, type FetchLike } from '../src/index.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/didit/${name}`, import.meta.url), 'utf8');
const creditBureau = diditRecordService('gbr_kingdom_credit_bureau') as RecordService;

/** Answers every request with one status and body, and keeps what was sent. */
function answering(status: number, body: string) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    sent.push({ url, init });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  };
  return { sent, fetchImpl };
}

// Invented details only.
const request = {
  service: creditBureau,
  values: {
    first_name: 'Anna',
    last_name: 'Eriksson',
    date_of_birth: '1984-03-12',
    address: { street_1: '1 Test Street', city: 'Testville', postal_code: 'TE1 1ST', country: 'GB' },
  },
  consent: true,
  idempotencyKey: 'run-key-1',
};

const check = async (status: number, body: string) => {
  const { sent, fetchImpl } = answering(status, body);
  const answer = await new DiditRecordsAdapter({ apiKey: 'test-key', fetchImpl }).check(request);
  return { answer, sent };
};

describe('Didit record checks', () => {
  it('asks for one check, statelessly, without Didit deciding, and says the person consented', async () => {
    const { sent } = await check(200, fixture('match.json'));
    expect(sent).toHaveLength(1);
    const [{ url, init }] = sent as [{ url: string; init: RequestInit }];
    expect(url).toBe(DIDIT_RECORDS_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'x-api-key': 'test-key', 'idempotency-key': 'run-key-1' });
    expect(JSON.parse(String(init.body))).toEqual({
      issuing_state: 'GBR',
      services: ['gbr_kingdom_credit_bureau'],
      first_name: 'Anna',
      last_name: 'Eriksson',
      date_of_birth: '1984-03-12',
      address: { street_1: '1 Test Street', city: 'Testville', postal_code: 'TE1 1ST', country: 'GB' },
      consent: true,
      save_api_request: false,
      partial_match_action: 'NO_ACTION',
      no_match_action: 'NO_ACTION',
    });
  });

  it('reads a match, a partial match and no match from the comparison, keeping only known field results', async () => {
    expect((await check(200, fixture('match.json'))).answer).toEqual({
      serviceId: 'gbr_kingdom_credit_bureau',
      outcome: 'match',
      fields: { full_name: 'full_match', date_of_birth: 'full_match', address: 'full_match' },
      reference: 'c4d5e6f7-8901-2345-6789-abcdef012345',
    });
    const partial = (await check(200, fixture('partial.json'))).answer;
    expect(partial.outcome).toBe('partial_match');
    expect(partial.fields).toEqual({
      full_name: 'full_match',
      date_of_birth: 'full_match',
      address: 'partial_match',
    });
    // Didit's own status says Approved here; the comparison says no match, and that is what counts.
    expect((await check(200, fixture('no-match.json'))).answer.outcome).toBe('no_match');
  });

  it('reads a live answer recorded from Didit, whose own status disagrees with its comparison', async () => {
    // Recorded on 2026-12-17 with a live key and an invented person. Didit's status says Approved
    // because its own decision is switched off; the comparison says no match, and that is what counts.
    const { fetchImpl } = answering(200, fixture('live-no-match.json'));
    const residential = diditRecordService('gbr_kingdom_residential') as RecordService;
    const answer = await new DiditRecordsAdapter({ apiKey: 'test-key', fetchImpl }).check({
      ...request,
      service: residential,
    });
    expect(answer).toEqual({
      serviceId: 'gbr_kingdom_residential',
      outcome: 'no_match',
      fields: { full_name: 'full_match', date_of_birth: 'no_match', address: 'no_match' },
      reference: '00000000-0000-4000-8000-000000000001',
    });
  });

  it('counts a check missing from the ones that answered as not answered', async () => {
    const { answer } = await check(200, fixture('not-answered.json'));
    expect(answer).toMatchObject({
      outcome: 'unavailable',
      problem: 'The record source did not answer (empty provider response).',
    });
  });

  it('names the fields a refused request lacks, never their values', async () => {
    const { answer } = await check(400, fixture('refused-400.json'));
    expect(answer.outcome).toBe('refused');
    expect(answer.problem).toBe('Didit refused the details as sent: date of birth, postal code.');
    expect(answer.problem).not.toContain('TE1');
  });

  it('says a check the account cannot run is a setup problem, not the case', async () => {
    const { answer } = await check(400, fixture('not-live-400.json'));
    expect(answer.outcome).toBe('unavailable');
    expect(answer.problem).toMatch(/not enabled this check/);
  });

  it('never counts a sandbox answer, which is made up, as a match', async () => {
    const { answer } = await check(200, fixture('sandbox.json'));
    expect(answer.outcome).toBe('unavailable');
    expect(answer.problem).toMatch(/sandbox/);
  });

  it('sends a full match that carries a warning to a person', async () => {
    const { answer } = await check(200, fixture('superseded.json'));
    expect(answer).toMatchObject({
      outcome: 'inconclusive',
      problem: 'Didit flagged the answer: document superseded.',
    });
  });

  it('turns a refused key, no credit, a rate limit and an outage into an unanswered check', async () => {
    expect((await check(401, '{}')).answer.problem).toBe('Didit refused the API key.');
    expect(
      (await check(403, '{"error":"You don\'t have enough credits to perform this request."}')).answer
        .problem,
    ).toBe('The Didit account has no credit left.');
    expect((await check(403, '{"detail":"disabled until your first top-up"}')).answer.problem).toMatch(
      /unlocked/,
    );
    expect((await check(429, '{}')).answer.outcome).toBe('unavailable');
    expect((await check(502, '{}')).answer).toMatchObject({
      outcome: 'unavailable',
      problem: expect.stringContaining('502'),
    });
  });

  it('never reads an answer it cannot parse as a match', async () => {
    expect((await check(200, 'not json')).answer.outcome).toBe('inconclusive');
    expect((await check(200, '{"database_validation":{"match_type":"perfect"}}')).answer.outcome).toBe(
      'inconclusive',
    );
    expect((await check(200, '{"database_validation":{"match_type":null}}')).answer.outcome).toBe(
      'inconclusive',
    );
  });

  it('reports a request that never came back as not answered', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('socket hang up');
    };
    const answer = await new DiditRecordsAdapter({ apiKey: 'k', fetchImpl }).check(request);
    expect(answer).toMatchObject({ outcome: 'unavailable', problem: 'Didit did not answer in time.' });
  });
});
