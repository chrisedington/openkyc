import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';

// The computer that handed the flow to a phone follows it through this route.

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

const status = (token: string) => api.server.app.request(`/api/applicant/${token}/status`);

describe('applicant status', () => {
  it('says how far the applicant has got, without any of their details', async () => {
    const created = await api.createKycCase(api.keyA);
    const before = await status(created.applicantToken);
    expect(before.status).toBe(200);
    const text = await before.text();
    expect(JSON.parse(text)).toMatchObject({
      state: 'awaiting_applicant',
      progress: { uploads: { id_front: 0, proof_of_address: 0 } },
      missingSteps: expect.arrayContaining(['id_document']),
    });
    for (const personal of ['Anna', 'Eriksson', '1974-08-12', 'profile'])
      expect(text).not.toContain(personal);

    // What one device sends, the other sees.
    const sent = await api.uploadDocument(
      created.applicantToken,
      'proof_of_address',
      Buffer.from('%PDF-1.7 statement'),
    );
    expect(sent.status).toBe(201);
    const after = (await (await status(created.applicantToken)).json()) as {
      progress: { uploads: { proof_of_address: number } };
    };
    expect(after.progress.uploads.proof_of_address).toBe(1);
  });

  it('knows no link it did not issue', async () => {
    const res = await status('not-a-real-token');
    expect(res.status).toBe(404);
  });
});
