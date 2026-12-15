import { signWebhookPayload } from '@openkyc/core';
import { describe, expect, it } from 'vitest';
import { OpenKYCClient, OpenKYCSdkError, OpenKYCWebhookError, verifyWebhook } from '../src/index.ts';

// Shapes against the real server are covered in apps/web/server/sdk-contract.test.ts.

const recording = (status: number, body: string) => {
  const sent: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    sent.push({ url: String(input), init });
    return new Response(body, { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { sent, fetchImpl };
};

describe('OpenKYCClient', () => {
  it('needs an address and a key', () => {
    expect(() => new OpenKYCClient({ baseUrl: '', apiKey: 'k' })).toThrow(/baseUrl/);
    expect(() => new OpenKYCClient({ baseUrl: 'https://kyc.example.com', apiKey: '' })).toThrow(/apiKey/);
  });

  it('sends the key and leaves unset filters out of the query', async () => {
    const { sent, fetchImpl } = recording(200, JSON.stringify({ cases: [], nextCursor: null }));
    const client = new OpenKYCClient({ baseUrl: 'https://kyc.example.com/', apiKey: 'okyc_test', fetchImpl });
    await client.listCases({ externalRef: 'acct_1', status: undefined, limit: 20 });
    expect(sent[0]?.url).toBe('https://kyc.example.com/api/v1/cases?externalRef=acct_1&limit=20');
    expect(new Headers(sent[0]?.init?.headers).get('Authorization')).toBe('Bearer okyc_test');
  });

  it('turns a refusal into an error with its code', async () => {
    const { fetchImpl } = recording(
      409,
      JSON.stringify({ error: 'same_status', message: 'Already declined.' }),
    );
    const client = new OpenKYCClient({ baseUrl: 'https://kyc.example.com', apiKey: 'okyc_test', fetchImpl });
    const failure = await client
      .recordDecision('case_1', {
        outcome: 'declined',
        reason: 'Outside our appetite.',
        declineReason: 'REQUIREMENTS_NOT_MET',
        decidedBy: 'staff_1',
      })
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(OpenKYCSdkError);
    expect(failure).toMatchObject({ status: 409, code: 'same_status', message: 'Already declined.' });
  });

  it('still reports a refusal whose body is not JSON', async () => {
    const { fetchImpl } = recording(502, '<html>Bad gateway</html>');
    const client = new OpenKYCClient({ baseUrl: 'https://kyc.example.com', apiKey: 'okyc_test', fetchImpl });
    await expect(client.getDecision('case_1')).rejects.toMatchObject({ status: 502, code: 'request_failed' });
  });
});

describe('verifyWebhook', () => {
  const body = JSON.stringify({
    id: 'evt_1',
    event: 'case.status_changed',
    caseId: 'case_1',
    status: 'approved',
  });
  const now = Date.UTC(2026, 11, 14, 10);
  const header = signWebhookPayload('whsec_test', now / 1000, body);

  it('returns the event when the signature is good', () => {
    expect(verifyWebhook(body, header, 'whsec_test', { nowMs: now })).toMatchObject({
      id: 'evt_1',
      status: 'approved',
    });
  });

  it('refuses a changed body, another secret, an old delivery or no signature', () => {
    expect(() => verifyWebhook(`${body} `, header, 'whsec_test', { nowMs: now })).toThrow(
      OpenKYCWebhookError,
    );
    expect(() => verifyWebhook(body, header, 'whsec_other', { nowMs: now })).toThrow(OpenKYCWebhookError);
    expect(() => verifyWebhook(body, header, 'whsec_test', { nowMs: now + 301_000 })).toThrow(/tolerance/);
    expect(() => verifyWebhook(body, null, 'whsec_test', { nowMs: now })).toThrow(OpenKYCWebhookError);
  });
});
