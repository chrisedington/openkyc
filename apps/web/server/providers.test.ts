import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditEvents, providerConfigs, withTenant } from '@openkyc/db';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// Saving a provider: what the judging-model list accepts, that every save is recorded, and who may.

let t: TestServer;

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  return {
    tenantId,
    admin: (await t.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await t.signInMember(tenantId, 'reviewer')).cookie,
  };
}

const save = (cookie: string, body: Record<string, unknown>) =>
  t.request('/api/v1/providers', withAuth({ cookie }, { method: 'PUT', body }));

const openRouter = (settings: Record<string, unknown>, credentials?: Record<string, string>) => ({
  family: 'model',
  provider: 'openrouter',
  enabled: true,
  settings,
  ...(credentials ? { credentials } : {}),
});

const ollama = (settings: Record<string, unknown>) => ({
  family: 'model',
  provider: 'ollama',
  enabled: true,
  settings,
});

async function messageOf(res: Response): Promise<string> {
  return ((await res.json()) as { message?: string }).message ?? '';
}

const savesRecorded = (tenantId: string) =>
  withTenant(t.server.runtime.db, tenantId, (tx) =>
    tx
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.action, 'provider.configured')))
      .orderBy(asc(auditEvents.createdAt)),
  );

const configuredFor = async (cookie: string) =>
  (
    (await (await t.request('/api/v1/providers', withAuth({ cookie }))).json()) as {
      configured: Array<{ provider: string }>;
    }
  ).configured.map((p) => p.provider);

beforeAll(async () => {
  t = await createTestServer();
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('saving a provider', () => {
  it('takes up to three judging models, each once, on a text-model provider with a key', async () => {
    const a = await workspace('Judges A');
    const tooMany = await save(a.admin, openRouter({ judgeModelIds: ['a', 'b', 'c', 'd'] }, { apiKey: 'k' }));
    expect(tooMany.status).toBe(400);
    expect(await messageOf(tooMany)).toBe('Judging models: At most 3 models.');

    const twice = await save(a.admin, openRouter({ judgeModelIds: ['a', 'a'] }, { apiKey: 'k' }));
    expect(await messageOf(twice)).toBe('Judging models: List each model once.');

    const noKey = await save(a.admin, openRouter({ judgeModelIds: ['vendor/a'] }));
    expect(noKey.status).toBe(400);
    expect(await messageOf(noKey)).toMatch(/API key first/);

    const onJev = await save(a.admin, {
      family: 'decision_model',
      provider: 'typesafe-jev',
      enabled: true,
      settings: { judgeModelIds: ['x'] },
    });
    expect(onJev.status).toBe(400);

    // Jev switched on without a key would send every judged check to a person.
    const jev = (enabled: boolean, credentials?: { apiKey: string }) =>
      save(a.admin, {
        family: 'decision_model',
        provider: 'typesafe-jev',
        enabled,
        settings: {},
        credentials,
      });
    const jevNoKey = await jev(true);
    expect(jevNoKey.status).toBe(400);
    expect(await messageOf(jevNoKey)).toBe("Add this provider's API key before turning it on.");
    expect((await jev(false)).status).toBe(200);
    expect((await jev(true, { apiKey: 'k' })).status).toBe(200);
    expect((await jev(true)).status).toBe(200);

    const ok = await save(
      a.admin,
      openRouter({ judgeModelIds: [' vendor/a ', 'vendor/b'] }, { apiKey: 'k' }),
    );
    expect(ok.status).toBe(200);
    const { provider } = (await ok.json()) as { provider: { settings: Record<string, unknown> } };
    expect(provider.settings['judgeModelIds']).toEqual(['vendor/a', 'vendor/b']);

    // The key saved before still counts.
    const again = await save(a.admin, openRouter({ judgeModelIds: ['vendor/a'] }));
    expect(again.status).toBe(200);
  });

  it('records every save, not only the first, with the judging models and whether the key changed', async () => {
    const b = await workspace('Judges B');
    expect((await save(b.admin, openRouter({ judgeModelIds: ['vendor/a'] }, { apiKey: 'k' }))).status).toBe(
      200,
    );
    expect((await save(b.admin, openRouter({ judgeModelIds: ['vendor/a', 'vendor/b'] }))).status).toBe(200);

    const entries = await savesRecorded(b.tenantId);
    expect(entries.map((e) => e.metadata)).toEqual([
      {
        family: 'model',
        provider: 'openrouter',
        enabled: true,
        keyChanged: true,
        judgeModelIds: ['vendor/a'],
      },
      {
        family: 'model',
        provider: 'openrouter',
        enabled: true,
        keyChanged: false,
        judgeModelIds: ['vendor/a', 'vendor/b'],
      },
    ]);
  });

  it('keeps one row per provider when first saves race, with the key one of them sent', async () => {
    const r = await workspace('Race R');
    const saves = await Promise.all([
      save(r.admin, openRouter({ modelId: 'vendor/a' }, { apiKey: 'k' })),
      ...Array.from({ length: 4 }, () => save(r.admin, openRouter({ modelId: 'vendor/b' }))),
    ]);
    expect(saves.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
    const rows = await withTenant(t.server.runtime.db, r.tenantId, (tx) =>
      tx.select().from(providerConfigs).where(eq(providerConfigs.tenantId, r.tenantId)),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.encryptedCredentials).toEqual(expect.any(String));
  });

  it('lets only an admin save, and shows one workspace nothing of another', async () => {
    const c = await workspace('Judges C');
    const d = await workspace('Judges D');
    expect((await save(c.reviewer, openRouter({}))).status).toBe(403);
    expect((await save(c.admin, openRouter({ judgeModelIds: ['vendor/c'] }, { apiKey: 'k' }))).status).toBe(
      200,
    );

    expect(await configuredFor(c.admin)).toEqual(['openrouter']);
    expect(await configuredFor(d.admin)).toEqual([]);
  });

  it('shows every member who judges, and no member any key', async () => {
    const e = await workspace('Judges E');
    await save(
      e.admin,
      openRouter({ judgeModelIds: ['vendor/e'], modelId: 'vendor/s' }, { apiKey: 'sk-secret-e' }),
    );
    await save(e.admin, {
      family: 'model',
      provider: 'ollama',
      enabled: true,
      settings: { judgeModelIds: ['llama3.2'] },
    });
    await save(e.admin, {
      family: 'screening',
      provider: 'opensanctions',
      enabled: false,
      settings: { baseUrl: 'http://yente.internal' },
    });

    const res = await t.request('/api/v1/providers', withAuth({ cookie: e.reviewer }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('sk-secret-e');
    // The address of a self-hosted server is for admins.
    expect(text).not.toContain('yente.internal');
    const body = JSON.parse(text) as {
      configured: Array<{ provider: string; keyNeeded: boolean }>;
      models: { judges: Array<{ id: string; kind: string }>; summary: unknown };
    };
    // Whether it needs a key comes from the address the member is not sent: a yente server needs none.
    expect(body.configured.find((r) => r.provider === 'opensanctions')?.keyNeeded).toBe(false);
    expect(body.configured.find((r) => r.provider === 'openrouter')?.keyNeeded).toBe(true);
    expect(body.models.judges.map((j) => [j.id, j.kind])).toEqual([
      ['judge:ollama:llama3.2', 'text'],
      ['judge:openrouter:vendor/e', 'text'],
    ]);
    expect(body.models.summary).toEqual({ provider: 'openrouter', modelId: 'vendor/s' });

    // A member of another workspace sees none of it.
    const other = await workspace('Judges E2');
    const theirs = await t.request('/api/v1/providers', withAuth({ cookie: other.reviewer }));
    expect(theirs.status).toBe(200);
    const theirText = await theirs.text();
    expect(theirText).not.toContain('vendor/e');
    expect(JSON.parse(theirText)).toMatchObject({ configured: [], models: { judges: [], summary: null } });
  });

  it('shows an admin the whole of each provider’s settings, but never its key', async () => {
    const f = await workspace('Judges F');
    await save(f.admin, {
      family: 'screening',
      provider: 'opensanctions',
      enabled: false,
      settings: { baseUrl: 'http://yente.internal' },
    });
    const text = await (await t.request('/api/v1/providers', withAuth({ cookie: f.admin }))).text();
    expect(text).toContain('yente.internal');
  });

  it('takes no address on a text model, so case data goes only to the instance’s Ollama', async () => {
    const g = await workspace('Judges G');
    const refused = await save(
      g.admin,
      ollama({ judgeModelIds: ['llama3.2'], baseUrl: 'http://elsewhere.test/v1' }),
    );
    expect(refused.status).toBe(400);
    expect(await messageOf(refused)).toBe('A text model takes only a summary model and judging models.');
    expect(await configuredFor(g.admin)).toEqual([]);

    const notText = await save(g.admin, {
      family: 'model',
      provider: 'somewhere-else',
      enabled: true,
      settings: {},
    });
    expect(notText.status).toBe(400);
    expect(await messageOf(notText)).toBe('This is not a text-model provider.');

    expect((await save(g.admin, ollama({ modelId: ' llama3.2 ' }))).status).toBe(200);
  });

  it('reports a saved key that cannot be read as no key, as the investigation finds it', async () => {
    const h = await workspace('Judges H');
    await save(h.admin, openRouter({ judgeModelIds: ['vendor/h'] }, { apiKey: 'sk-h' }));
    await withTenant(t.server.runtime.db, h.tenantId, (tx) =>
      tx
        .update(providerConfigs)
        .set({ encryptedCredentials: 'not-a-ciphertext' })
        .where(and(eq(providerConfigs.tenantId, h.tenantId), eq(providerConfigs.provider, 'openrouter'))),
    );

    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const read = async (cookie: string) =>
        (await (await t.request('/api/v1/providers', withAuth({ cookie }))).json()) as {
          configured: Array<{ provider: string; hasCredentials: boolean; keyUnreadable?: boolean }>;
          models: { judges: Array<{ id: string; kind: string }> };
        };
      const admin = await read(h.admin);
      expect(admin.configured).toEqual([
        expect.objectContaining({ provider: 'openrouter', hasCredentials: false, keyUnreadable: true }),
      ]);
      expect(admin.models.judges.map((j) => [j.id, j.kind])).toEqual([
        ['judge:openrouter:vendor/h', 'unavailable'],
      ]);

      const reviewer = await read(h.reviewer);
      expect(reviewer.configured[0]).not.toHaveProperty('keyUnreadable');
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('tells every member what each check uses, from its own workspace only', async () => {
    type Check = { id: string; state: string; keyPage?: { url: string } };
    const readinessFor = async (cookie: string) =>
      ((await (await t.request('/api/v1/providers', withAuth({ cookie }))).json()) as { readiness: Check[] })
        .readiness;
    const screening = async (cookie: string) =>
      (await readinessFor(cookie)).find((c) => c.id === 'screening');

    const l = await workspace('Setup L');
    const m = await workspace('Setup M');
    expect(await screening(l.reviewer)).toMatchObject({ state: 'person' });

    // Another workspace's list screens nothing here.
    const imported = await t.request(
      '/api/v1/sanctions/import',
      withAuth(
        { cookie: m.admin },
        {
          method: 'POST',
          body: { sourceList: 'Invented list', csv: 'id,name\n1,Invented Person' },
        },
      ),
    );
    expect(imported.status).toBe(200);
    expect(await screening(m.reviewer)).toMatchObject({ state: 'automatic' });
    expect(await screening(l.reviewer)).toMatchObject({ state: 'person' });

    // OpenSanctions' hosted service, on without a key, screens nothing, and says where a key is made.
    await save(l.admin, { family: 'screening', provider: 'opensanctions', enabled: true, settings: {} });
    expect(await screening(l.reviewer)).toMatchObject({
      state: 'person',
      keyPage: { url: 'https://www.opensanctions.org/account/' },
    });
    expect(await readinessFor(l.reviewer)).toEqual(await readinessFor(l.admin));

    // A self-hosted yente needs no key, and its address stays with the admins.
    const yente = 'https://yente.internal.example.com';
    await save(l.admin, {
      family: 'screening',
      provider: 'opensanctions',
      enabled: true,
      settings: { baseUrl: yente },
    });
    expect(await screening(l.reviewer)).toMatchObject({ state: 'automatic' });
    const seenBy = async (cookie: string) =>
      (await t.request('/api/v1/providers', withAuth({ cookie }))).text();
    expect(await seenBy(l.admin)).toContain('yente.internal');
    expect(await seenBy(l.reviewer)).not.toContain('yente.internal');
  });

  it('takes credentials only as one API key with something in it', async () => {
    const k = await workspace('Judges K');
    const refused: Record<string, string>[] = [{}, { apiKey: '   ' }, { apiKey: 'k', token: 't' }];
    for (const credentials of refused) {
      expect((await save(k.admin, openRouter({}, credentials))).status).toBe(400);
    }
    expect(await configuredFor(k.admin)).toEqual([]);
    expect((await save(k.admin, openRouter({}, { apiKey: ' sk-k ' }))).status).toBe(200);
  });
});
