import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { questionnaireResponses, withTenant } from '@openkyc/db';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const validAnswers = {
  employment_status: 'employed',
  source_of_funds: ['salary'],
  expected_monthly_volume_usd: 1000,
  is_pep: false,
  us_tax_person: false,
};

describe('applicant questionnaire answers', () => {
  it('rejects unknown answers and bounds the body before storing it', async () => {
    const { id, applicantToken } = await api.createKycCase(api.keyA);
    const submit = (answers: Record<string, unknown>) =>
      api.server.app.request(`/api/applicant/${applicantToken}/questionnaire`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answers }),
      });
    const storedAnswers = async () =>
      withTenant(api.runtime.db, api.tenantA, async (tx) => {
        const [row] = await tx
          .select({ answers: questionnaireResponses.answers })
          .from(questionnaireResponses)
          .where(and(eq(questionnaireResponses.caseId, id), eq(questionnaireResponses.tenantId, api.tenantA)))
          .limit(1);
        return row?.answers;
      });

    const unknown = await submit({ ...validAnswers, unrequested: { nested: 'x'.repeat(4096) } });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: 'invalid_field_answers',
      invalidFields: ['unknown_answer'],
    });
    expect(await storedAnswers()).toBeUndefined();

    expect((await submit(validAnswers)).status).toBe(200);
    expect(await storedAnswers()).toEqual(validAnswers);

    const oversized = await submit({ ...validAnswers, is_pep: true, pep_role: 'x'.repeat(1_100_000) });
    expect(oversized.status).toBe(413);
    expect(await storedAnswers()).toEqual(validAnswers);
  });
});
