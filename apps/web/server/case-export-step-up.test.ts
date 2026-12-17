import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, TEST_MEMBER_PASSWORD, withAuth, type TestServer } from './test-harness.ts';

describe('case archive export confirmation', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('requires recent confirmation for a session and keeps scoped API key access', async () => {
    const { tenantId } = await t.createTenant('Archive export');
    const fullKey = await t.createApiKey(tenantId, ['*']);
    const readKey = await t.createApiKey(tenantId, ['cases:read']);
    const created = await t.request(
      '/api/v1/cases',
      withAuth(
        { apiKey: fullKey },
        { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Invented Applicant' } } },
      ),
    );
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    const path = `/api/v1/cases/${id}/export`;
    const { cookie } = await t.signInMember(tenantId, 'reviewer');
    const asSession = () => t.request(path, withAuth({ cookie }));

    const blocked = await asSession();
    expect(blocked.status).toBe(403);
    expect((await blocked.json()) as { error: string }).toMatchObject({ error: 'step_up_required' });
    expect((await t.request(path, withAuth({ apiKey: readKey }))).status).toBe(200);

    const confirmed = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'password', password: TEST_MEMBER_PASSWORD } }),
    );
    expect(confirmed.status).toBe(200);
    const exported = await asSession();
    expect(exported.status).toBe(200);
    expect((await exported.json()) as { case: { id: string } }).toMatchObject({ case: { id } });
  });
});
