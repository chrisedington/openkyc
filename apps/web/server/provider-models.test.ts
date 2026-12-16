import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ModelCatalogUnavailable, type ModelCatalog } from '@openkyc/adapters';
import type { TextModelOption, TextModelProvider } from '@openkyc/core';
import { createTestServer, withAuth, type TestServer } from './test-harness.ts';

// The models an admin chooses from: who may ask, and that the answer holds nothing of a workspace.

let t: TestServer;
const asked: TextModelProvider[] = [];
let failing = false;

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
    if (failing) throw new ModelCatalogUnavailable('down');
    return { models: [opus], fetchedAt: new Date('2026-12-16T09:00:00Z') };
  },
};

async function workspace(name: string) {
  const { tenantId } = await t.createTenant(name);
  return {
    tenantId,
    admin: (await t.signInMember(tenantId, 'admin')).cookie,
    reviewer: (await t.signInMember(tenantId, 'reviewer')).cookie,
  };
}

const models = (cookie: string, provider: string) =>
  t.request(`/api/v1/providers/${provider}/models`, withAuth({ cookie }));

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
    failing = true;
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
});
