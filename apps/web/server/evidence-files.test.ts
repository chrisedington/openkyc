import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents, evidence, getOrCreateTenantDek, withTenant } from '@openkyc/db';
import { createApiFixture, fixturePhoto, type ApiFixture } from './api-test-fixture.ts';

let api: ApiFixture;
let caseId: string;
let photo: { id: string; storageKey: string; sha256: string };

const fileOf = (key: string, id = caseId, evidenceId = photo.id) =>
  api.call(key, 'GET', `/api/v1/cases/${id}/evidence/${evidenceId}/file`);

const viewsOf = async (tenantId: string) =>
  withTenant(api.runtime.db, tenantId, (tx) =>
    tx
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'evidence.file_viewed'))),
  );

beforeAll(async () => {
  api = await createApiFixture();
  const created = await api.createKycCase(api.keyA);
  caseId = created.id;
  const uploaded = await api.uploadDocument(
    created.applicantToken,
    'id_front',
    fixturePhoto('specimen-passport-photo'),
  );
  expect(uploaded.status).toBe(201);
  const [row] = await withTenant(api.runtime.db, api.tenantA, (tx) =>
    tx
      .select({ id: evidence.id, storageKey: evidence.storageKey, sha256: evidence.sha256 })
      .from(evidence)
      .where(and(eq(evidence.caseId, caseId), eq(evidence.tenantId, api.tenantA))),
  );
  if (!row?.storageKey || !row.sha256) throw new Error('The upload stored no file.');
  photo = { id: row.id, storageKey: row.storageKey, sha256: row.sha256 };
}, 60_000);

afterAll(async () => {
  await api?.drop();
});

describe('evidence files', () => {
  it('serves the applicant’s photo as it arrived, and records that someone looked', async () => {
    const res = await fileOf(api.keyA);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'image/jpeg',
      'content-disposition': `inline; filename="${photo.id}.jpg"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    });
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(photo.sha256);
    expect(await viewsOf(api.tenantA)).toHaveLength(1);
  });

  it('keeps another workspace out, and records nothing for it', async () => {
    expect((await fileOf(api.keyB)).status).toBe(404);
    const other = await api.createKycCase(api.keyB);
    // The photo's ID under a case the caller does own is still not theirs.
    expect((await fileOf(api.keyB, other.id)).status).toBe(404);
    expect(await viewsOf(api.tenantB)).toHaveLength(0);
  });

  it('offers a PDF as a download named as one, never shown in the page', async () => {
    const created = await api.createKycCase(api.keyA);
    const sent = await api.uploadDocument(
      created.applicantToken,
      'proof_of_address',
      Buffer.from('%PDF-1.7 statement'),
    );
    expect(sent.status).toBe(201);
    const [row] = await withTenant(api.runtime.db, api.tenantA, (tx) =>
      tx
        .select({ id: evidence.id })
        .from(evidence)
        .where(and(eq(evidence.caseId, created.id), eq(evidence.kind, 'proof_of_address'))),
    );
    if (!row) throw new Error('The upload stored no evidence.');
    const res = await fileOf(api.keyA, created.id, row.id);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${row.id}.pdf"`,
    });
  });

  it('answers 404 for evidence that has no file', async () => {
    expect((await fileOf(api.keyA, caseId, 'ev_missing')).status).toBe(404);
  });

  it('refuses a stored file that no longer matches what the applicant sent', async () => {
    const replaced = await withTenant(api.runtime.db, api.tenantA, async (tx) => {
      const dek = await getOrCreateTenantDek(tx, api.runtime.crypto, api.tenantA);
      return api.runtime.crypto.encryptBytes(dek, api.tenantA, fixturePhoto('person-b-portrait'));
    });
    await api.server.config.storage.putObject(photo.storageKey, replaced, 'application/octet-stream');
    const res = await fileOf(api.keyA);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'file_changed' });
  });
});
