import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

describe('a closed applicant link', () => {
  it('shows completion without returning the stored profile or questionnaire', async () => {
    const { id, applicantToken } = await api.createKycCase(api.keyA);
    const answers = await api.server.app.request(`/api/applicant/${applicantToken}/questionnaire`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        answers: {
          employment_status: 'employed',
          source_of_funds: ['salary'],
          expected_monthly_volume_usd: 1000,
          is_pep: false,
          us_tax_person: false,
        },
      }),
    });
    expect(answers.status).toBe(200);

    const withdrawn = await api.call(api.keyA, 'POST', `/api/v1/cases/${id}/withdraw`, {
      reason: 'Opened by mistake.',
    });
    expect(withdrawn.status).toBe(200);

    const flow = await api.server.app.request(`/api/applicant/${applicantToken}`);
    expect(flow.status).toBe(200);
    const body = (await flow.json()) as Record<string, unknown>;
    expect(body['state']).toBe('withdrawn');
    expect(Object.keys(body).sort()).toEqual([
      'brand',
      'caseId',
      'referenceCode',
      'retentionDays',
      'returnUrl',
      'state',
    ]);

    const status = await api.server.app.request(`/api/applicant/${applicantToken}/status`);
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ state: 'withdrawn' });
  });
});
