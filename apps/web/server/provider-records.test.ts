import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// Record checks: which of a record provider's checks a workspace may turn on, and who sees them.

let t: TestServer;

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  return {
    tenantId,
    admin: (await t.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await t.signInMember(tenantId, 'reviewer')).cookie,
  };
}

const didit = (over: Record<string, unknown> = {}) => ({
  family: 'identity_records',
  provider: 'didit',
  enabled: false,
  settings: { services: ['gbr_kingdom_residential'] },
  ...over,
});

const save = (cookie: string, body: Record<string, unknown>) =>
  t.request('/api/v1/providers', withAuth({ cookie }, { method: 'PUT', body }));

async function providersOf(cookie: string) {
  const res = await t.request('/api/v1/providers', withAuth({ cookie }));
  return (await res.json()) as {
    configured: Array<{ provider: string; enabled: boolean; settings: Record<string, unknown> }>;
    readiness: Array<{ id: string; state: string; source: string }>;
  };
}

const messageOf = async (res: Response) => ((await res.json()) as { message?: string }).message ?? '';

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('saving record checks', () => {
  it('takes only checks the provider offers, each once, and nothing else in its settings', async () => {
    const { admin } = await workspace('Records Settings');
    const unknown = await save(admin, didit({ settings: { services: ['gbr_everything'] } }));
    expect(unknown.status).toBe(400);
    expect(await messageOf(unknown)).toBe('One of these checks is not offered.');
    const twice = await save(
      admin,
      didit({ settings: { services: ['gbr_kingdom_residential', 'gbr_kingdom_residential'] } }),
    );
    expect(await messageOf(twice)).toBe('List each check once.');
    const extra = await save(
      admin,
      didit({ settings: { services: [], baseUrl: 'https://elsewhere.example' } }),
    );
    expect(extra.status).toBe(400);
    const notRecords = await save(admin, didit({ provider: 'opensanctions' }));
    expect(await messageOf(notRecords)).toBe('This is not a record provider.');
  });

  it("takes on each provider only that provider's own checks", async () => {
    const { admin } = await workspace('Records Providers');
    const verifyNow = (services: string[]) => didit({ provider: 'verifynow', settings: { services } });
    expect((await save(admin, verifyNow(['zaf_said_verification']))).status).toBe(200);
    const foreign = await save(admin, verifyNow(['gbr_kingdom_residential']));
    expect(await messageOf(foreign)).toBe('One of these checks is not offered.');
  });

  it('takes a Twilio key only as SID:secret', async () => {
    const { admin } = await workspace('Records Twilio');
    const twilio = (apiKey: string) =>
      didit({ provider: 'twilio', settings: { services: ['gbr_identity_match'] }, credentials: { apiKey } });
    const bare = await save(admin, twilio('just-a-secret'));
    expect(bare.status).toBe(400);
    expect(await messageOf(bare)).toBe('An API key SID and its secret, as SID:secret.');
    expect((await save(admin, twilio(`SK${'a'.repeat(32)}:secret`))).status).toBe(200);
  });

  it('lets checks be chosen before a key, but not the provider be turned on without one', async () => {
    const { admin } = await workspace('Records Key');
    expect((await save(admin, didit())).status).toBe(200);
    const on = await save(admin, didit({ enabled: true }));
    expect(on.status).toBe(400);
    expect(await messageOf(on)).toBe("Add this provider's API key before turning it on.");
    expect((await save(admin, didit({ enabled: true, credentials: { apiKey: 'sandbox-key' } }))).status).toBe(
      200,
    );
    const { readiness } = await providersOf(admin);
    expect(readiness.find((c) => c.id === 'records')).toMatchObject({
      state: 'automatic',
      source: 'Didit record checks',
    });
  });

  it('shows every member which checks run, only an admin changes them, and no workspace sees another’s', async () => {
    const a = await workspace('Records Alpha');
    const b = await workspace('Records Beta');
    expect((await save(a.admin, didit())).status).toBe(200);
    expect((await save(a.reviewer, didit({ settings: { services: [] } }))).status).toBe(403);
    const seen = (await providersOf(a.reviewer)).configured.find((p) => p.provider === 'didit');
    expect(seen?.settings).toEqual({ services: ['gbr_kingdom_residential'] });
    expect((await providersOf(b.admin)).configured.find((p) => p.provider === 'didit')).toBeUndefined();
  });
});
