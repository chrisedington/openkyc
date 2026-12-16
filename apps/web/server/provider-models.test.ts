import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ModelCatalogUnavailable, type ModelCatalog } from '@openkyc/adapters';
import type { TextModelOption, TextModelProvider } from '@openkyc/core';
import { loadServerConfig } from './config.ts';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The models an admin chooses from: who may ask, and that the answer holds nothing of a workspace.

let t: TestServer;
const asked: TextModelProvider[] = [];
let failing: false | 'unreachable' | 'off' = false;

const opus: TextModelOption = {
  id: 'anthropic/claude-opus-5.5',
  name: 'Claude Opus 5.5',
  vendor: 'anthropic',
  contextWindow: 1_000_000,
  pricePerMillion: { input: 4, output: 20 },
  structuredOutput: true,
};

const catalog: ModelCatalog = {
  async list(provider) {
    asked.push(provider);
    if (failing) throw new ModelCatalogUnavailable('down', failing);
    return { models: [opus], fetchedAt: new Date('2026-12-16T09:00:00Z') };
  },
};

async function workspace(name: string, server: TestServer = t) {
  const { tenantId } = await server.createTenant(name);
  return {
    tenantId,
    admin: (await server.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await server.signInMember(tenantId, 'reviewer')).cookie,
  };
}

const models = (cookie: string, provider: string, server: TestServer = t) =>
  server.request(`/api/v1/providers/${provider}/models`, withAuth({ cookie }));

const saveOllama = (server: TestServer, cookie: string, enabled: boolean) =>
  server.request(
    '/api/v1/providers',
    withAuth(
      { cookie },
      {
        method: 'PUT',
        body: { family: 'model', provider: 'ollama', enabled, settings: { judgeModelIds: ['judge-a'] } },
      },
    ),
  );

beforeAll(async () => {
  t = await createTestServer();
  t.server.config.modelCatalog = catalog;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

describe('the models a provider offers', () => {
  it('lists them for an admin, and not for a reviewer or a provider without models', async () => {
    const ws = await workspace('Model Lists');
    const res = await models(ws.admin, 'openrouter');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      provider: 'openrouter',
      models: [opus],
      fetchedAt: '2026-12-16T09:00:00.000Z',
    });
    expect((await models(ws.reviewer, 'openrouter')).status).toBe(403);
    expect((await models(ws.admin, 'opensanctions')).status).toBe(404);
    expect((await t.request('/api/v1/providers/openrouter/models')).status).toBe(401);
    // Self-hosted, the admin is the operator, so the instance's Ollama is theirs to list.
    expect((await models(ws.admin, 'ollama')).status).toBe(200);
  });

  it('answers every workspace alike, with nothing another workspace saved', async () => {
    const a = await workspace('Model Lists A');
    const b = await workspace('Model Lists B');
    const saved = await t.request(
      '/api/v1/providers',
      withAuth(
        { cookie: a.admin },
        {
          method: 'PUT',
          body: {
            family: 'model',
            provider: 'openrouter',
            enabled: true,
            settings: { modelId: 'workspace-a/private-model' },
            credentials: { apiKey: 'sk-workspace-a-key' },
          },
        },
      ),
    );
    expect(saved.status).toBe(200);
    const fromA = await (await models(a.admin, 'openrouter')).text();
    const fromB = await (await models(b.admin, 'openrouter')).text();
    expect(fromB).toBe(fromA);
    expect(fromB).not.toContain('workspace-a');
    expect(fromB).not.toContain('sk-workspace');
  });

  it('says the provider did not answer, so the admin types an id', async () => {
    const ws = await workspace('Model Lists Down');
    failing = 'unreachable';
    try {
      const res = await models(ws.admin, 'vercel_ai_gateway');
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({
        error: 'models_unavailable',
        message: 'Vercel AI Gateway did not send its list of models. Type a model id instead.',
      });
    } finally {
      failing = false;
    }
    expect(asked).toContain('vercel_ai_gateway');
  });

  it('says when this server reads no hosted lists, as MODEL_LISTS=off sets', async () => {
    const ws = await workspace('Model Lists Off');
    failing = 'off';
    try {
      const res = await models(ws.admin, 'openrouter');
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({
        error: 'models_off',
        message: "This server does not read OpenRouter's list of models. Type a model id instead.",
      });
    } finally {
      failing = false;
    }
    const off = loadServerConfig({
      APP_ENV: 'test',
      DATABASE_URL: 'postgres://localhost/unused',
      MODEL_LISTS: ' Off ',
    });
    const refused = await off.modelCatalog.list('vercel_ai_gateway').catch((e: unknown) => e);
    expect((refused as ModelCatalogUnavailable).reason).toBe('off');
  });
});

describe('the operator’s Ollama on a cloud service', () => {
  let cloud: TestServer;

  beforeAll(async () => {
    cloud = await createTestServer({ DEPLOYMENT_MODE: 'cloud' });
    cloud.server.config.modelCatalog = catalog;
  }, 60_000);

  afterAll(async () => {
    await cloud?.close();
  });

  it('lists its models only to a workspace that has turned Ollama on, by its own setting', async () => {
    const a = await workspace('Cloud Models A', cloud);
    const b = await workspace('Cloud Models B', cloud);
    const refused = await models(a.admin, 'ollama', cloud);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({
      error: 'models_not_offered',
      message: 'Turn Ollama on for this workspace to choose from its models. Until then, type a model id.',
    });

    // Another workspace turning it on unlocks nothing for this one.
    expect((await saveOllama(cloud, b.admin, true)).status).toBe(200);
    expect((await models(b.admin, 'ollama', cloud)).status).toBe(200);
    expect((await models(a.admin, 'ollama', cloud)).status).toBe(404);

    // Saved but off is not on.
    expect((await saveOllama(cloud, a.admin, false)).status).toBe(200);
    expect((await models(a.admin, 'ollama', cloud)).status).toBe(404);
    expect((await saveOllama(cloud, a.admin, true)).status).toBe(200);
    expect((await models(a.admin, 'ollama', cloud)).status).toBe(200);
  });

  it('lists the hosted providers’ public models to any admin', async () => {
    const ws = await workspace('Cloud Models Hosted', cloud);
    expect((await models(ws.admin, 'openrouter', cloud)).status).toBe(200);
    expect((await models(ws.reviewer, 'openrouter', cloud)).status).toBe(403);
  });
});
