import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { recordService, type RecordService } from '@openkyc/core';
import { VERIFYNOW_VERIFY_URL, VerifyNowRecordsAdapter, type FetchLike } from '../src/index.ts';
import { compareName, compareSurname } from '../src/record-compare.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/verifynow/${name}`, import.meta.url), 'utf8');
const basic = recordService('verifynow', 'zaf_said_verification') as RecordService;
const realTime = recordService('verifynow', 'zaf_home_affairs_real_time') as RecordService;

function answering(status: number, body: string) {
  const sent: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    sent.push({ url, init });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  };
  return { sent, fetchImpl };
}

// Invented details only.
const values = {
  national_id: '8001015009087',
  first_name: 'Thandi',
  last_name: 'Nkosi',
  date_of_birth: '1980-01-01',
};

const check = async (status: number, body: string, service = basic, over: Record<string, string> = {}) => {
  const { sent, fetchImpl } = answering(status, body);
  const answer = await new VerifyNowRecordsAdapter({ apiKey: 'test-key', fetchImpl }).check({
    service,
    values: { ...values, ...over },
    consent: true,
    idempotencyKey: 'run-key-0001',
  });
  return { answer, sent };
};

describe('VerifyNow record checks', () => {
  it('sends only the ID number, for the check asked, as a live request', async () => {
    const { sent } = await check(200, fixture('said-valid.json'));
    const [{ url, init }] = sent as [{ url: string; init: RequestInit }];
    expect(url).toBe(VERIFYNOW_VERIFY_URL);
    expect(init.headers).toMatchObject({ 'x-api-key': 'test-key', 'idempotency-key': 'run-key-0001' });
    expect(JSON.parse(String(init.body))).toEqual({
      reportType: 'said_verification',
      idNumber: '8001015009087',
      mode: 'production',
    });
    const real = await check(200, fixture('real-time-blocked.json'), realTime);
    expect(JSON.parse(String(real.sent[0]?.init.body)).reportType).toBe('home_affairs_real_time_idv');
  });

  it('compares the names and date of birth on record, and keeps only how they compared', async () => {
    const { answer } = await check(200, fixture('said-valid.json'));
    expect(answer).toEqual({
      serviceId: 'zaf_said_verification',
      outcome: 'match',
      fields: {
        identification_number: 'full_match',
        last_name: 'full_match',
        first_name: 'full_match',
        date_of_birth: 'full_match',
      },
      reference: '10000001',
    });
    expect(JSON.stringify(answer)).not.toContain('NKOSI');
  });

  it('fails a surname or date of birth that differs, and only partly matches a first name that does', async () => {
    expect(
      (await check(200, fixture('said-valid.json'), basic, { last_name: 'Dlamini' })).answer.outcome,
    ).toBe('no_match');
    expect(
      (await check(200, fixture('said-valid.json'), basic, { date_of_birth: '1981-01-01' })).answer.outcome,
    ).toBe('no_match');
    expect(
      (await check(200, fixture('said-valid.json'), basic, { first_name: 'Sipho' })).answer.outcome,
    ).toBe('partial_match');
  });

  it('never passes an ID Home Affairs does not hold, a holder it lists as deceased, or a blocked ID', async () => {
    expect((await check(200, fixture('said-invalid.json'))).answer).toMatchObject({
      outcome: 'no_match',
      problem: 'Home Affairs does not hold this ID number as valid.',
    });
    expect((await check(200, fixture('no-record.json'))).answer.outcome).toBe('no_match');
    expect((await check(404, '{}')).answer.outcome).toBe('no_match');
    const deceased = (await check(200, fixture('real-time-deceased.json'), realTime)).answer;
    expect(deceased).toMatchObject({ outcome: 'no_match', problem: expect.stringContaining('deceased') });
    // The record's photo is never kept.
    expect(JSON.stringify(deceased)).not.toContain('aW52');
    expect((await check(200, fixture('real-time-blocked.json'), realTime)).answer).toMatchObject({
      outcome: 'inconclusive',
      problem: 'Home Affairs has blocked this ID number.',
    });
  });

  it('reads validity from the status text when the record has no IDValid, and goes to a person when neither says', async () => {
    expect((await check(200, fixture('said-status-only.json'))).answer.outcome).toBe('match');
    // Only the documented wording counts: "valid" elsewhere in a status says nothing.
    const vague = fixture('said-status-only.json').replace('ID Number Valid', 'Unable to confirm if valid');
    expect((await check(200, vague)).answer.outcome).toBe('inconclusive');
    expect((await check(200, fixture('said-unknown.json'))).answer).toMatchObject({
      outcome: 'inconclusive',
      problem: 'VerifyNow did not say whether Home Affairs holds this ID number as valid.',
    });
  });

  it('never passes a record that calls the holder alive but gives a date of death', async () => {
    expect((await check(200, fixture('said-death-conflict.json'))).answer).toMatchObject({
      outcome: 'inconclusive',
      problem: 'The Home Affairs record gives a date of death but does not list the holder as deceased.',
    });
  });

  it('turns a refused key, no credit, a rate limit, an outage and an unreadable answer into no pass', async () => {
    expect((await check(401, '{}')).answer.problem).toBe('VerifyNow refused the API key.');
    expect((await check(402, '{}')).answer.problem).toBe('The VerifyNow account has no credit left.');
    expect((await check(429, '{}')).answer.outcome).toBe('unavailable');
    expect((await check(502, '{}')).answer.outcome).toBe('unavailable');
    expect((await check(400, '{}')).answer.outcome).toBe('refused');
    expect((await check(200, '{"results":{}}')).answer.outcome).toBe('inconclusive');
  });
});

describe('comparing a name with the record', () => {
  it('matches every given word in full, some in part, and none not at all, ignoring case and accents', () => {
    expect(compareName('thandi', 'THANDI GRACE')).toBe('full_match');
    expect(compareName('Thandi Zola', 'THANDI GRACE')).toBe('partial_match');
    expect(compareName('Sipho', 'THANDI GRACE')).toBe('no_match');
    expect(compareName('José', 'JOSE')).toBe('full_match');
  });
});

describe('comparing a surname with the record', () => {
  it('matches in full only the same words both ways, ignoring particles', () => {
    expect(compareSurname('Nkosi', 'NKOSI')).toBe('full_match');
    expect(compareSurname('van der Merwe', 'VAN DER MERWE')).toBe('full_match');
    expect(compareSurname('Merwe', 'VAN DER MERWE')).toBe('full_match');
    expect(compareSurname('Nkosi', 'NKOSI DLAMINI')).toBe('partial_match');
    expect(compareSurname('Nkosi Dlamini', 'NKOSI')).toBe('partial_match');
    expect(compareSurname('de', 'DE VILLIERS')).toBe('no_match');
    expect(compareSurname('Dlamini', 'NKOSI')).toBe('no_match');
  });

  it('never passes a surname that only partly matches the record', async () => {
    const { answer } = await check(200, fixture('said-valid.json'), basic, { last_name: 'Nkosi Dlamini' });
    expect(answer.outcome).toBe('partial_match');
  });
});
