import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEvents, EnvelopeCrypto, members, organizations, users, workflows } from '@openkyc/db';
import { loadServerConfig } from './config.ts';
import { createTestServer, TEST_SETUP_TOKEN, withAuth, type TestServer } from './test-harness.ts';
import { createOwnedWorkspace, WorkspaceLimitReached } from './tenant-provision.ts';

// Cloud mode lets anyone who proves their address create a workspace and own it. Each workspace
// is its own tenant: nothing in one is visible from another.

interface Me {
  user: { role: string };
  tenant: { id: string; name: string; plan: string } | null;
  workspaces: { id: string; name: string }[];
  canCreateWorkspace: boolean;
}

const asJson = <T>(res: Response) => res.json() as Promise<T>;

/** Requests as one signed-in person; `from` sets the client address a trusted proxy reports. */
function client(t: TestServer, cookie: string, from?: string) {
  const headers = { Origin: 'https://verify.openkyc.dev', ...(from ? { 'X-Forwarded-For': from } : {}) };
  return (method: string, path: string, body?: unknown) =>
    t.request(path, withAuth({ cookie }, { method, body, headers }));
}

describe('signing up in cloud mode', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer({ DEPLOYMENT_MODE: 'cloud' });
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('lets someone who proved their address create a workspace and own it', async () => {
    const status = await asJson<{ signUpOpen: boolean }>(await t.request('/api/setup/status'));
    expect(status.signUpOpen).toBe(true);

    const ana = await t.signInByCode('ana.silva@example.com');
    const call = client(t, ana.cookie);
    expect((await asJson<{ error: string }>(await call('GET', '/api/security/me'))).error).toBe(
      'no_workspace',
    );

    const before = await asJson<{ needsName: boolean; owned: number; limit: number }>(
      await call('GET', '/api/workspaces/new'),
    );
    expect(before).toMatchObject({ needsName: true, owned: 0, limit: 3 });

    const created = await call('POST', '/api/workspaces', { workspaceName: 'Lumen Pay', name: 'Ana Silva' });
    expect(created.status).toBe(201);
    const { tenantId } = await asJson<{ tenantId: string }>(created);

    const me = await asJson<Me>(await call('GET', '/api/security/me'));
    expect(me.tenant).toMatchObject({ id: tenantId, name: 'Lumen Pay', plan: 'cloud_starter' });
    expect(me.user.role).toBe('owner');
    expect(me.canCreateWorkspace).toBe(true);

    // It starts with the same flows a self-hosted workspace does.
    const flows = await asJson<{ workflows: unknown[] }>(await call('GET', '/api/v1/workflows'));
    expect(flows.workflows.length).toBeGreaterThan(0);

    const [entry] = await t.testDb.runtime.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'workspace.created')));
    expect(entry?.actorUserId).toBe(ana.userId);
  });

  it("keeps each workspace's cases to its own people", async () => {
    const owner = await t.signInByCode('owner.one@example.com');
    const other = await t.signInByCode('owner.two@example.com');
    const created = await Promise.all(
      [owner, other].map(async (who, i) => {
        const res = await client(t, who.cookie)('POST', '/api/workspaces', {
          workspaceName: `Workspace ${i + 1}`,
          name: `Owner ${i + 1}`,
        });
        return (await asJson<{ tenantId: string }>(res)).tenantId;
      }),
    );
    const [first = ''] = created;

    const key = await t.createApiKey(first, ['cases:read', 'cases:write']);
    const made = await t.request(
      '/api/v1/cases',
      withAuth(
        { apiKey: key },
        { method: 'POST', body: { subjectType: 'person', person: { fullName: 'Lena Moreau' } } },
      ),
    );
    expect(made.status).toBe(201);
    const { id } = await asJson<{ id: string }>(made);

    expect((await client(t, owner.cookie)('GET', `/api/v1/cases/${id}`)).status).toBe(200);
    expect((await client(t, other.cookie)('GET', `/api/v1/cases/${id}`)).status).toBe(404);
    const theirs = await asJson<{ cases: { id: string }[] }>(
      await client(t, other.cookie)('GET', '/api/v1/cases'),
    );
    expect(theirs.cases.map((c) => c.id)).not.toContain(id);
  });

  it('leaves nothing behind when the starter setup fails, so a retry still fits the limit', async () => {
    const userId = 'usr_fail_0001';
    const db = t.testDb.runtime.db;
    await db
      .insert(users)
      .values({ id: userId, name: 'Kofi Mensah', email: 'kofi.mensah@example.com', emailVerified: true });
    class FailingKeys extends EnvelopeCrypto {
      override generateWrappedDek(): never {
        throw new Error('The key service is down.');
      }
    }
    const broken = {
      ...t.testDb.runtime,
      crypto: new FailingKeys({ primaryKey: 'test-master-key-0123456789abcdef0123' }),
    };
    const input = { name: 'Mensah Remit', ownerUserId: userId, plan: 'cloud_starter', maxOwned: 1 };

    await expect(createOwnedWorkspace(broken, input)).rejects.toThrow('The key service is down.');
    expect(await db.select().from(members).where(eq(members.userId, userId))).toHaveLength(0);
    expect(await db.select().from(organizations).where(eq(organizations.name, 'Mensah Remit'))).toHaveLength(
      0,
    );

    const { tenantId } = await createOwnedWorkspace(t.testDb.runtime, input);
    expect(await db.select().from(workflows).where(eq(workflows.tenantId, tenantId))).not.toHaveLength(0);
  });

  it('keeps no workspace whose creation record could not be written', async () => {
    const userId = 'usr_audit_0001';
    const db = t.testDb.runtime.db;
    await db
      .insert(users)
      .values({ id: userId, name: 'Sara Lind', email: 'sara.lind@example.com', emailVerified: true });
    const input = { name: 'Lind Payments', ownerUserId: userId, plan: 'cloud_starter', maxOwned: 1 };

    // JSON has no big integers, so this record cannot be stored.
    await expect(
      createOwnedWorkspace(t.testDb.runtime, { ...input, auditMetadata: { unstorable: 1n } }),
    ).rejects.toThrow();
    expect(await db.select().from(members).where(eq(members.userId, userId))).toHaveLength(0);
    expect(await db.select().from(organizations).where(eq(organizations.name, 'Lind Payments'))).toHaveLength(
      0,
    );
  });

  it('finds the workspace a request created even after its creator stops owning it', async () => {
    const userId = 'usr_retry_0001';
    const db = t.testDb.runtime.db;
    await db
      .insert(users)
      .values({ id: userId, name: 'Ravi Menon', email: 'ravi.menon@example.com', emailVerified: true });
    const input = {
      name: 'Menon Capital',
      ownerUserId: userId,
      plan: 'cloud_starter',
      maxOwned: 3,
      requestKey: '3c9d8e7f-6a5b-4c3d-8e2f-1a0b9c8d7e6f',
    };
    const first = await createOwnedWorkspace(t.testDb.runtime, input);
    // Another owner made them an admin.
    await db.update(members).set({ role: 'admin' }).where(eq(members.userId, userId));

    expect(await createOwnedWorkspace(t.testDb.runtime, input)).toEqual({
      tenantId: first.tenantId,
      created: false,
    });
    expect(await db.select().from(organizations).where(eq(organizations.name, 'Menon Capital'))).toHaveLength(
      1,
    );
  });

  it('lets only one of several requests at once take the last place', async () => {
    const userId = 'usr_race_0001';
    await t.testDb.runtime.db
      .insert(users)
      .values({ id: userId, name: 'Lea Martin', email: 'lea.martin@example.com', emailVerified: true });
    // Open the connections first, so the six calls run side by side rather than one per new connection.
    await Promise.all(Array.from({ length: 8 }, () => t.testDb.runtime.pool.query('select pg_sleep(0.05)')));
    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        createOwnedWorkspace(t.testDb.runtime, {
          name: `Martin ${i}`,
          ownerUserId: userId,
          plan: 'cloud_starter',
          maxOwned: 1,
        }),
      ),
    );
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
    const refused = attempts.flatMap((a) => (a.status === 'rejected' ? [a.reason] : []));
    expect(refused.every((reason) => reason instanceof WorkspaceLimitReached)).toBe(true);
  });

  it('can still be claimed by its operator after people have signed up, and the claim reaches no one else', async () => {
    const before = await asJson<{ claimed: boolean; signUpOpen: boolean }>(
      await t.request('/api/setup/status'),
    );
    expect(before).toMatchObject({ claimed: false, signUpOpen: true });

    const claim = await t.request(
      '/api/setup/claim',
      withAuth(
        { cookie: '' },
        {
          method: 'POST',
          body: {
            name: 'Noor Haddad',
            email: 'noor.operator@example.com',
            password: 'OpenKycPassphrase2026!',
            workspaceName: 'Haddad Operations',
            setupToken: TEST_SETUP_TOKEN,
          },
        },
      ),
    );
    expect(claim.status).toBe(201);
    expect((await asJson<{ claimed: boolean }>(await t.request('/api/setup/status'))).claimed).toBe(true);

    const operator = await t.signInByCode('noor.operator@example.com');
    const me = await asJson<Me>(await client(t, operator.cookie)('GET', '/api/security/me'));
    expect(me.workspaces.map((w) => w.name)).toEqual(['Haddad Operations']);
  });
});

describe('what sign-up asks of a new owner', () => {
  let t: TestServer;
  const terms = 'https://openkyc.example/terms';
  const privacy = 'https://openkyc.example/privacy';

  beforeAll(async () => {
    t = await createTestServer({
      DEPLOYMENT_MODE: 'cloud',
      CLOUD_TERMS_URL: terms,
      CLOUD_PRIVACY_URL: privacy,
      CLOUD_MAX_WORKSPACES_PER_USER: '2',
      // So a test can come from its own address and stay clear of the others' rate limit.
      TRUST_PROXY_HOPS: '1',
    });
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('refuses an account made with a password for an address no one proved', async () => {
    const res = await t.request(
      '/api/auth/sign-up/email',
      withAuth(
        { cookie: '' },
        {
          method: 'POST',
          body: { name: 'Someone', email: 'victim@example.com', password: 'AnotherPassphrase2026!' },
          headers: { Origin: 'https://verify.openkyc.dev' },
        },
      ),
    );
    expect(res.ok).toBe(false);
    expect(await res.text()).toMatch(/emailed/);
    expect((await t.request('/api/workspaces/new')).status).toBe(401);
  });

  it('needs a name, plain text, agreement to the terms, and keeps to the limit', async () => {
    const who = await t.signInByCode('noor.haddad@example.com');
    const call = client(t, who.cookie);
    const errorOf = async (body: unknown) =>
      (await asJson<{ error: string }>(await call('POST', '/api/workspaces', body))).error;

    expect(await errorOf({ workspaceName: 'Haddad Trading' })).toBe('name_required');
    expect(await errorOf({ workspaceName: 'Haddad Trading', name: 'Noor Haddad' })).toBe('terms_required');
    // Workspace names go into invitation emails, so a link in one could pass for a real one.
    expect(
      await errorOf({ workspaceName: 'Claim at www.example.com', name: 'Noor Haddad', acceptedTerms: terms }),
    ).toBe('invalid_workspace_name');

    const first = await call('POST', '/api/workspaces', {
      workspaceName: 'Haddad Trading',
      name: 'Noor Haddad',
      acceptedTerms: terms,
    });
    expect(first.status).toBe(201);
    const { tenantId } = await asJson<{ tenantId: string }>(first);
    const [entry] = await t.testDb.runtime.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'workspace.created')));
    expect(entry?.metadata).toMatchObject({ termsAccepted: terms });
    // This caller did not say which privacy notice it showed, so none is recorded as shown.
    expect(entry?.metadata).not.toHaveProperty('privacyNotice');

    // A second one opens in this session, and both are on the switcher.
    const second = await call('POST', '/api/workspaces', {
      workspaceName: 'Haddad Imports',
      acceptedTerms: terms,
    });
    expect(second.status).toBe(201);
    const me = await asJson<Me>(await call('GET', '/api/security/me'));
    expect(me.tenant?.name).toBe('Haddad Imports');
    expect(me.workspaces).toHaveLength(2);

    const third = await call('POST', '/api/workspaces', {
      workspaceName: 'Haddad Three',
      acceptedTerms: terms,
    });
    expect(third.status).toBe(409);
    expect((await asJson<{ error: string }>(third)).error).toBe('workspace_limit');
  });

  it('refuses a form shown to another account, other terms or another privacy notice', async () => {
    const who = await t.signInByCode('ines.duarte@example.com');
    const call = client(t, who.cookie, '198.51.100.8');
    const body = { workspaceName: 'Duarte Exchange', name: 'Ines Duarte', acceptedTerms: terms };

    const otherAccount = await call('POST', '/api/workspaces', {
      ...body,
      accountEmail: 'tomas@example.com',
    });
    expect(otherAccount.status).toBe(409);
    expect((await asJson<{ error: string }>(otherAccount)).error).toBe('account_changed');

    const oldTerms = await call('POST', '/api/workspaces', {
      ...body,
      acceptedTerms: 'https://openkyc.example/terms-2025',
    });
    expect(oldTerms.status).toBe(409);
    expect((await asJson<{ error: string }>(oldTerms)).error).toBe('terms_changed');

    // A page opened before terms were set showed none; one that showed a privacy notice the server
    // no longer links showed something else.
    for (const shown of [
      { acceptedTerms: null },
      { privacyNotice: 'https://openkyc.example/privacy-2025' },
    ]) {
      const res = await call('POST', '/api/workspaces', { ...body, ...shown });
      expect((await asJson<{ error: string }>(res)).error).toBe('terms_changed');
    }

    const ok = await call('POST', '/api/workspaces', { ...body, accountEmail: 'Ines.Duarte@example.com' });
    expect(ok.status).toBe(201);
  });

  it('answers a repeated request with the workspace it already created', async () => {
    const who = await t.signInByCode('omar.farouk@example.com');
    const call = client(t, who.cookie, '198.51.100.7');
    const body = {
      workspaceName: 'Farouk Trade',
      name: 'Omar Farouk',
      acceptedTerms: terms,
      privacyNotice: privacy,
      requestKey: '6f1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7',
    };

    const first = await call('POST', '/api/workspaces', body);
    expect(first.status).toBe(201);
    const { tenantId } = await asJson<{ tenantId: string }>(first);
    const [created] = await t.testDb.runtime.db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'workspace.created')));
    expect(created?.metadata).toMatchObject({ termsAccepted: terms, privacyNotice: privacy });
    // The person moves on to a second workspace before the first answer's retry arrives.
    const second = await call('POST', '/api/workspaces', {
      workspaceName: 'Farouk Freight',
      acceptedTerms: terms,
      requestKey: '0b6c2d1e-7f3a-4c5b-9d8e-1a2b3c4d5e6f',
    });
    const secondId = (await asJson<{ tenantId: string }>(second)).tenantId;

    const again = await call('POST', '/api/workspaces', body);
    expect(again.status).toBe(200);
    expect(await asJson<{ tenantId: string }>(again)).toEqual({ tenantId });
    const me = await asJson<Me>(await call('GET', '/api/security/me'));
    expect(me.tenant?.id).toBe(secondId);
    expect(me.workspaces).toHaveLength(2);
  });
});

describe('a self-hosted server', () => {
  let t: TestServer;

  beforeAll(async () => {
    t = await createTestServer();
  }, 60_000);

  afterAll(async () => {
    await t?.close();
  });

  it('takes no sign-ups: workspaces grow by invitation', async () => {
    expect((await asJson<{ signUpOpen: boolean }>(await t.request('/api/setup/status'))).signUpOpen).toBe(
      false,
    );
    const { tenantId } = await t.createTenant('Invite Only Co');
    const member = await t.signInMember(tenantId, 'owner');
    const res = await client(t, member.cookie)('POST', '/api/workspaces', { workspaceName: 'Another' });
    expect(res.status).toBe(403);
    expect((await asJson<{ error: string }>(res)).error).toBe('sign_up_closed');
  });
});

describe('cloud mode settings', () => {
  const base = { DATABASE_URL: 'postgres://openkyc:unused@127.0.0.1:5439/unused', DEPLOYMENT_MODE: 'cloud' };
  const production = {
    ...base,
    APP_ENV: 'production',
    APP_URL: 'https://verify.openkyc.dev',
    BETTER_AUTH_SECRET: 'a-very-long-unique-random-production-secret-string-0001',
    OPENKYC_MASTER_KEY: 'a-very-long-unique-random-production-master-key-0001',
  };

  it('needs email in production, since sign-up is by emailed code', () => {
    expect(() => loadServerConfig(production)).toThrow(/SMTP_HOST/);
    expect(loadServerConfig({ ...production, SMTP_HOST: 'smtp.example.com' }).signUp.open).toBe(true);
    // Closing registration closes sign-up, and with it the need for email.
    expect(loadServerConfig({ ...production, DISABLE_REGISTRATION: 'true' }).signUp.open).toBe(false);
  });

  it('refuses private networks for outbound calls, insecure links and an unusable limit', () => {
    expect(() => loadServerConfig({ ...base, OUTBOUND_ALLOWED_NETWORKS: '10.0.0.0/8' })).toThrow(
      /OUTBOUND_ALLOWED_NETWORKS/,
    );
    expect(() => loadServerConfig({ ...base, CLOUD_TERMS_URL: 'http://example.com/terms' })).toThrow(
      /CLOUD_TERMS_URL/,
    );
    for (const unusable of ['0', '1.5', '3 workspaces']) {
      expect(() => loadServerConfig({ ...base, CLOUD_MAX_WORKSPACES_PER_USER: unusable })).toThrow(
        /CLOUD_MAX_WORKSPACES_PER_USER/,
      );
    }
    expect(loadServerConfig(base).signUp.maxWorkspacesPerUser).toBe(3);
  });
});
