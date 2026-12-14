import { describe, expect, it } from 'vitest';
import { OpenKYCClient, OpenKYCSdkError, signWebhookPayload, verifyWebhookSignature } from '../src/index.ts';

describe('@openkyc/sdk', () => {
  it('sends authenticated REST requests and serializes query filters', async () => {
    const captured: Array<{ url: string; method: string; auth: string | null; body: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      captured.push({
        url,
        method: init?.method ?? 'GET',
        auth: headers.get('Authorization'),
        body: typeof init?.body === 'string' ? init.body : null,
      });

      if (url.endsWith('/api/v1/queues')) {
        return new Response(
          JSON.stringify({
            needsReview: 2,
            assignedToMe: 1,
            waitingOnApplicant: 1,
            monitoringAlerts: 0,
            investigating: 0,
            totalCases: 4,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes('/api/v1/cases?')) {
        return new Response(JSON.stringify({ cases: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/api/v1/cases') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            case: { id: 'case_1', referenceCode: 'KYC-1001', state: 'collecting' },
            subject: { id: 'sub_1', displayName: 'Anna Maria Eriksson' },
            applicantUrl: 'https://verify.example.com/verify/tok_123',
            expiresAt: '2026-12-20T00:00:00.000Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(JSON.stringify({ error: 'not_found', message: 'No such resource' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const client = new OpenKYCClient({
      baseUrl: 'https://verify.example.com/',
      apiKey: 'okyc_test_key_123',
      fetchImpl: mockFetch,
    });

    const queues = await client.listQueues();
    expect(queues.needsReview).toBe(2);

    await client.listCases({ queue: 'needs_review', subjectType: 'business', q: 'Kestrelmoor', limit: 25 });
    expect(captured[1]?.url).toBe(
      'https://verify.example.com/api/v1/cases?queue=needs_review&subjectType=business&q=Kestrelmoor&limit=25',
    );
    expect(captured[1]?.auth).toBe('Bearer okyc_test_key_123');

    const created = await client.createCase({
      subjectType: 'person',
      person: { fullName: 'Anna Maria Eriksson', nationality: 'UTO' },
    });
    expect(created.case.referenceCode).toBe('KYC-1001');
    expect(created.applicantUrl).toBe('https://verify.example.com/verify/tok_123');

    await expect(client.getCase('missing_case')).rejects.toThrow(OpenKYCSdkError);
  });

  it('signs and verifies HMAC-SHA256 webhook signatures and rejects tampering or replay', () => {
    const secret = 'whsec_test_secret_0123456789abcdef';
    const body = JSON.stringify({ event: 'case.approved', caseId: 'case_123' });
    const nowSec = Math.floor(Date.now() / 1000);
    const header = signWebhookPayload(secret, nowSec, body);

    expect(verifyWebhookSignature(secret, header, body, { nowMs: (nowSec + 10) * 1000 }).valid).toBe(true);
    expect(verifyWebhookSignature(secret, header, `${body} `, { nowMs: (nowSec + 10) * 1000 }).valid).toBe(
      false,
    );
    expect(verifyWebhookSignature('wrong_secret', header, body, { nowMs: (nowSec + 10) * 1000 }).valid).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, header, body, { nowMs: (nowSec + 999) * 1000 }).valid).toBe(false);
  });
});
