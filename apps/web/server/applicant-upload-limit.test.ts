import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFixture, type ApiFixture } from './api-test-fixture.ts';
import { MAX_UPLOADS_PER_SLOT } from './applicant-case.ts';

let api: ApiFixture;

beforeAll(async () => {
  api = await createApiFixture();
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

// A PDF is stored as sent, so these uploads need no image reading.
const upload = (token: string, slot: string) => {
  const form = new FormData();
  form.set('slot', slot);
  form.set('file', new File(['%PDF-1.4\n% specimen\n%%EOF'], 'specimen.pdf', { type: 'application/pdf' }));
  return api.server.app.request(`/api/applicant/${token}/documents`, { method: 'POST', body: form });
};

describe('how often an applicant may send a document', () => {
  it('stops one document at its limit, keeps what was sent, and leaves the others open', async () => {
    const { applicantToken } = await api.createKycCase(api.keyA);
    for (let sent = 0; sent < MAX_UPLOADS_PER_SLOT; sent++) {
      expect((await upload(applicantToken, 'proof_of_address')).status).toBe(201);
    }
    const refused = await upload(applicantToken, 'proof_of_address');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({
      error: 'upload_limit_reached',
      message: expect.stringContaining('kept for review'),
    });

    const unreadable = new FormData();
    unreadable.set('slot', 'proof_of_address');
    unreadable.set('file', new File(['not an image'], 'bad.jpg', { type: 'image/jpeg' }));
    const refusedBeforeReading = await api.server.app.request(`/api/applicant/${applicantToken}/documents`, {
      method: 'POST',
      body: unreadable,
    });
    expect(refusedBeforeReading.status).toBe(409);
    expect(await refusedBeforeReading.json()).toMatchObject({ error: 'upload_limit_reached' });
    expect((await upload(applicantToken, 'corporate_document')).status).toBe(201);
  });
});
