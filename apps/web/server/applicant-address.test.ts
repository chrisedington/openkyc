import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

// A person's flow that compares a home address asks for it when the business did not send one, and
// only then; the person fills it in once, and never changes one the business sent.

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

interface Flow {
  asksAddress: boolean;
  profile: Record<string, unknown>;
  consent: { given: boolean; noticeSha256: string; notice: { collects: string[] } };
}

const flowOf = async (token: string) =>
  (await (await api.server.app.request(`/api/applicant/${token}`)).json()) as Flow;

const post = (token: string, path: string, body: unknown) =>
  api.server.app.request(`/api/applicant/${token}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

// Invented address only.
const ADDRESS = { line1: '1 Test Street', city: 'Testville', postalCode: 'TE1 1ST', country: 'GB' };

describe('the home address in the hosted flow', () => {
  it('is asked, and listed in the notice agreed to, when the business sent none', async () => {
    const created = await api.createKycCase(api.keyA, {}, { consent: false });
    const flow = await flowOf(created.applicantToken);
    expect(flow.asksAddress).toBe(true);
    expect(flow.consent.notice.collects[0]).toBe('Your home address');
    // The notice the page showed is the one the agreement is checked against.
    expect(
      (await post(created.applicantToken, '/consent', { noticeSha256: flow.consent.noticeSha256 })).status,
    ).toBe(200);

    expect((await post(created.applicantToken, '/profile', { address: ADDRESS })).status).toBe(200);
    const after = await flowOf(created.applicantToken);
    expect(after.asksAddress).toBe(false);
    expect(after.profile['address']).toEqual(ADDRESS);
  });

  it('is not asked when the business sent it, and the person cannot change it', async () => {
    const sent = { line1: '2 Sample Road', city: 'Exampleton', country: 'GB' };
    const created = await api.createKycCase(api.keyA, {
      person: { fullName: 'Anna Maria Eriksson', nationality: 'UTO', address: sent },
    });
    expect((await flowOf(created.applicantToken)).asksAddress).toBe(false);
    const res = await post(created.applicantToken, '/profile', { address: ADDRESS });
    expect(((await res.json()) as { ignored: string[] }).ignored).toEqual(['address']);
    expect((await flowOf(created.applicantToken)).profile['address']).toEqual(sent);
  });

  it('refuses an address without a street, a town or a country it can read', async () => {
    const created = await api.createKycCase(api.keyA);
    expect(
      (await post(created.applicantToken, '/profile', { address: { ...ADDRESS, city: '' } })).status,
    ).toBe(400);
    expect(
      (await post(created.applicantToken, '/profile', { address: { ...ADDRESS, country: 'Atlantis' } }))
        .status,
    ).toBe(400);
  });
});
