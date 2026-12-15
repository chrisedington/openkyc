import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

// Countries reach a case only in a form the checks can read: a high-risk list cannot match a
// country written as a name or a typo, so the person is told what to write instead.

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const sendProfile = (token: string, body: unknown) =>
  api.server.app.request(`/api/applicant/${token}/profile`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const openPerson = (person: Record<string, unknown>) =>
  api.call(api.keyA, 'POST', '/api/v1/cases', {
    subjectType: 'person',
    person: { fullName: 'Invented Applicant', ...person },
  });

describe('countries on a case', () => {
  it('the applicant is told how to write a country the checks cannot read', async () => {
    const { applicantToken } = await api.createKycCase(api.keyA);
    const refused = await sendProfile(applicantToken, { nationality: 'ZZ' });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toBe(
      'Use a country code, such as GB or GBR.',
    );
    expect((await sendProfile(applicantToken, { nationality: 'GBR' })).status).toBe(200);
  });

  it('a case is opened with a country in either form, and refused with one that names none', async () => {
    expect((await openPerson({ nationality: 'IRN' })).status).toBe(201);
    expect((await openPerson({ nationality: 'UK' })).status).toBe(201);
    expect((await openPerson({ nationality: 'ZZ' })).status).toBe(400);
  });
});
