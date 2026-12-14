import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { invitations, policies, workflows } from '@openkyc/db';
import { assertSignUpAllowed, SignUpRefused } from './signup-policy.ts';
import { cookieFrom, createTestServer, TEST_SETUP_TOKEN, withAuth, type TestServer } from './test-harness.ts';

const PERSON = { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12', nationality: 'UTO' };

describe('API access rules', () => {
  let t: TestServer;
  let tenantA: string;
  let tenantB: string;
  let fullKeyA: string;
  let fullKeyB: string;
  let readOnlyKeyA: string;
  let caseA: string;

  beforeAll(async () => {
    t = await createTestServer();
    ({ tenantId: tenantA } = await t.createTenant('Alpha FinTech'));
    ({ tenantId: tenantB } = await t.createTenant('Beta Commerce'));
    fullKeyA = await t.createApiKey(tenantA, ['*']);
    fullKeyB = await t.createApiKey(tenantB, ['*']);
    readOnlyKeyA = await t.createApiKey(tenantA, ['cases:read']);

    const res = await t.request(
      '/api/v1/cases',
      withAuth({ apiKey: fullKeyA }, { method: 'POST', body: { subjectType: 'person', person: PERSON } }),
    );
    expect(res.status).toBe(201);
    caseA = ((await res.json()) as { id: string }).id;
  });

  afterAll(async () => {
    await t?.close();
  });

  it('requires credentials', async () => {
    expect((await t.request('/api/v1/cases')).status).toBe(401);
    const bogus = await t.request('/api/v1/cases', withAuth({ apiKey: 'okyc_test_not_a_real_key' }));
    expect(bogus.status).toBe(401);
  });

  it('limits an API key to its scopes', async () => {
    expect((await t.request('/api/v1/cases', withAuth({ apiKey: readOnlyKeyA }))).status).toBe(200);
    const create = await t.request(
      '/api/v1/cases',
      withAuth({ apiKey: readOnlyKeyA }, { method: 'POST', body: { subjectType: 'person', person: PERSON } }),
    );
    expect(create.status).toBe(403);
    expect((await t.request('/api/v1/audit', withAuth({ apiKey: readOnlyKeyA }))).status).toBe(403);
  });

  it('never lets an API key manage keys, webhooks, providers or decisions', async () => {
    const attempts: Array<[string, string, unknown]> = [
      ['POST', '/api/v1/api-keys', { name: 'escalate', scopes: ['*'] }],
      ['GET', '/api/v1/api-keys', undefined],
      ['POST', '/api/v1/webhooks', { url: 'https://example.com/hook', events: ['case.state_changed'] }],
      ['PUT', '/api/v1/providers', { providers: [] }],
      ['POST', `/api/v1/cases/${caseA}/decide`, { outcome: 'approved', reason: 'Looks fine' }],
      ['POST', `/api/v1/cases/${caseA}/claim`, {}],
      ['POST', '/api/v1/subjects/sub_x/erase', {}],
    ];
    for (const [method, path, body] of attempts) {
      const res = await t.request(path, withAuth({ apiKey: fullKeyA }, { method, body }));
      expect({ path, status: res.status }).toEqual({ path, status: 403 });
    }
  });

  it("keeps every case route inside the caller's tenant", async () => {
    const list = (await (await t.request('/api/v1/cases', withAuth({ apiKey: fullKeyB }))).json()) as {
      cases: Array<{ id: string }>;
    };
    expect(list.cases.some((c) => c.id === caseA)).toBe(false);

    const crossTenant: Array<[string, string, unknown]> = [
      ['GET', `/api/v1/cases/${caseA}`, undefined],
      ['GET', `/api/v1/cases/${caseA}/export`, undefined],
      ['GET', `/api/v1/cases/${caseA}/evidence/evd_any`, undefined],
      ['POST', `/api/v1/cases/${caseA}/notes`, { body: 'Cross-tenant note' }],
      ['POST', `/api/v1/cases/${caseA}/withdraw`, { reason: 'Cross-tenant withdrawal' }],
      ['POST', `/api/v1/cases/${caseA}/investigate`, {}],
      ['GET', `/api/v1/audit?caseId=${caseA}`, undefined],
      ['GET', `/api/v1/audit/verify?caseId=${caseA}`, undefined],
    ];
    for (const [method, path, body] of crossTenant) {
      const res = await t.request(path, withAuth({ apiKey: fullKeyB }, { method, body }));
      const text = await res.text();
      expect({ path, leaked: res.ok && text.includes(caseA) }).toEqual({ path, leaked: false });
      expect({ path, ok: res.ok && method !== 'GET' }).toEqual({ path, ok: false });
    }

    const detail = await t.request(`/api/v1/cases/${caseA}`, withAuth({ apiKey: fullKeyA }));
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as { case: { state: string }; notes?: Array<{ body: string }> };
    expect(body.case.state).not.toBe('withdrawn');
  });

  it("refuses another tenant's workflow or policy when creating a case", async () => {
    const db = t.testDb.runtime.db;
    const [workflowA] = await db
      .select({ id: workflows.id })
      .from(workflows)
      .where(eq(workflows.tenantId, tenantA));
    const [policyA] = await db
      .select({ id: policies.id })
      .from(policies)
      .where(eq(policies.tenantId, tenantA));
    expect(workflowA && policyA).toBeTruthy();

    for (const ref of [{ workflowId: workflowA?.id }, { policyId: policyA?.id }]) {
      const res = await t.request(
        '/api/v1/cases',
        withAuth(
          { apiKey: fullKeyB },
          { method: 'POST', body: { subjectType: 'person', person: PERSON, ...ref } },
        ),
      );
      expect({ ref, ok: res.ok }).toEqual({ ref, ok: false });
    }
  });

  it('builds the applicant link from APP_URL, never the Host header', async () => {
    const res = await t.request(
      '/api/v1/cases',
      withAuth(
        { apiKey: fullKeyA },
        {
          method: 'POST',
          body: { subjectType: 'person', person: PERSON },
          headers: { Host: 'evil.example' },
        },
      ),
    );
    const created = (await res.json()) as { applicantUrl: string };
    expect(created.applicantUrl.startsWith('https://verify.openkyc.dev/verify/')).toBe(true);
  });
});

describe('First-owner claim, sign-up policy and step-up', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  });

  afterAll(async () => {
    await t?.close();
  });

  const claimBody = {
    name: 'Maya Osei',
    email: 'maya@example.com',
    password: 'OpenKycPassphrase2026!',
    workspaceName: 'Acme Pay',
  };

  it('refuses a claim without the setup token, then accepts it once', async () => {
    const noToken = await t.request(
      '/api/setup/claim',
      withAuth({ cookie: '' }, { method: 'POST', body: claimBody }),
    );
    expect(noToken.status).toBe(400);

    const wrong = await t.request(
      '/api/setup/claim',
      withAuth(
        { cookie: '' },
        { method: 'POST', body: { ...claimBody, setupToken: 'wrong-token-0123456789abcdef' } },
      ),
    );
    expect(wrong.status).toBe(401);

    const ok = await t.request(
      '/api/setup/claim',
      withAuth({ cookie: '' }, { method: 'POST', body: { ...claimBody, setupToken: TEST_SETUP_TOKEN } }),
    );
    expect(ok.status).toBe(201);

    const again = await t.request(
      '/api/setup/claim',
      withAuth(
        { cookie: '' },
        { method: 'POST', body: { ...claimBody, email: 'second@example.com', setupToken: TEST_SETUP_TOKEN } },
      ),
    );
    expect(again.status).toBe(403);
  });

  it('refuses sign-up without an invitation on an invite-only server', async () => {
    const db = t.testDb.runtime.db;
    await expect(assertSignUpAllowed(db, 'invite_only', 'stranger@example.com')).rejects.toBeInstanceOf(
      SignUpRefused,
    );
    await expect(assertSignUpAllowed(db, 'true', 'anyone@example.com')).rejects.toBeInstanceOf(SignUpRefused);
    await expect(assertSignUpAllowed(db, 'false', 'anyone@example.com')).resolves.toBeUndefined();

    const res = await t.request(
      '/api/auth/sign-up/email',
      withAuth(
        { cookie: '' },
        {
          method: 'POST',
          body: { name: 'Stranger', email: 'stranger@example.com', password: 'AnotherPassphrase2026!' },
          headers: { Origin: 'https://verify.openkyc.dev' },
        },
      ),
    );
    expect(res.ok).toBe(false);

    const [inv] = await db.select({ id: invitations.id }).from(invitations).limit(1);
    expect(inv).toBeUndefined();
  });

  it('needs a confirmed password before minting an API key, and blocks unsafe webhook URLs', async () => {
    const signIn = await t.request(
      '/api/auth/sign-in/email',
      withAuth(
        { cookie: '' },
        {
          method: 'POST',
          body: { email: claimBody.email, password: claimBody.password },
          headers: { Origin: 'https://verify.openkyc.dev' },
        },
      ),
    );
    expect(signIn.status).toBe(200);
    const cookie = cookieFrom(signIn);

    const blocked = await t.request(
      '/api/v1/api-keys',
      withAuth({ cookie }, { method: 'POST', body: { name: 'CI', scopes: ['cases:read'] } }),
    );
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { error: string }).error).toBe('step_up_required');

    const freeStepUp = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'session_fresh' } }),
    );
    expect(freeStepUp.status).toBe(400);

    const wrongPassword = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'password', password: 'not-my-password' } }),
    );
    expect(wrongPassword.status).toBe(401);

    const confirmed = await t.request(
      '/api/security/confirm',
      withAuth({ cookie }, { method: 'POST', body: { method: 'password', password: claimBody.password } }),
    );
    expect(confirmed.status).toBe(200);

    const minted = await t.request(
      '/api/v1/api-keys',
      withAuth({ cookie }, { method: 'POST', body: { name: 'CI', scopes: ['cases:read'] } }),
    );
    expect(minted.status).toBe(201);

    const ssrf = await t.request(
      '/api/v1/webhooks',
      withAuth(
        { cookie },
        {
          method: 'POST',
          body: { url: 'http://169.254.169.254/latest/meta-data', events: ['case.state_changed'] },
        },
      ),
    );
    expect(ssrf.status).toBe(400);
    expect(((await ssrf.json()) as { error: string }).error).toBe('unsafe_url');
  });
});
