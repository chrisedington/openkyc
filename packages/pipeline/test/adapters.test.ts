import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConsensusDecisionAdapter, DecisionModelUnavailableError } from '@openkyc/adapters';
import { assessReadiness, planModels, readinessOf, type ProviderSetup } from '@openkyc/core';
import { getOrCreateTenantDek, organizations, providerConfigs, withTenant } from '@openkyc/db';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { buildTenantAdapters, pipelineOptionsFromEnv } from '../src/index.ts';

interface SavedProvider {
  family: string;
  provider: string;
  enabled?: boolean;
  settings?: Record<string, unknown>;
  apiKey?: string;
  /** Stored as is, in place of an encrypted apiKey: a key that cannot be read. */
  storedCredentials?: string;
}

// A workspace of its own with these providers saved, and the adapters an investigation would use.
async function adaptersWith(testDb: TestDatabase, providers: SavedProvider[], allowFixtures = false) {
  const { runtime } = testDb;
  const tenantId = `org_judge_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(organizations).values({ id: tenantId, name: 'Judges Co', slug: tenantId });
  return withTenant(runtime.db, tenantId, async (tx) => {
    const dek = await getOrCreateTenantDek(tx, runtime.crypto, tenantId);
    for (const p of providers) {
      await tx.insert(providerConfigs).values({
        id: `prv_${randomUUID().slice(0, 12)}`,
        tenantId,
        family: p.family,
        provider: p.provider,
        enabled: p.enabled ?? true,
        settings: p.settings ?? {},
        encryptedCredentials:
          p.storedCredentials ??
          (p.apiKey ? runtime.crypto.encryptJson(dek, tenantId, { apiKey: p.apiKey }) : null),
      });
    }
    return buildTenantAdapters(runtime, tx, tenantId, { allowFixtures });
  });
}

describe('provider resolution', () => {
  let testDb: TestDatabase;
  const tenantId = `org_pipe_${randomUUID().slice(0, 8)}`;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    await testDb.runtime.db
      .insert(organizations)
      .values({ id: tenantId, name: 'Pipeline Co', slug: tenantId });
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it('allows fixtures only when the environment says development or test', () => {
    expect(pipelineOptionsFromEnv({ APP_ENV: 'development' }).allowFixtures).toBe(true);
    expect(pipelineOptionsFromEnv({ APP_ENV: 'test' }).allowFixtures).toBe(true);
    expect(pipelineOptionsFromEnv({ APP_ENV: 'production' }).allowFixtures).toBe(false);
    expect(pipelineOptionsFromEnv({}).allowFixtures).toBe(false);
  });

  it('never stands fixture data in for an unconfigured provider in production', async () => {
    const { runtime } = testDb;
    const production = await withTenant(runtime.db, tenantId, (tx) =>
      buildTenantAdapters(runtime, tx, tenantId, { allowFixtures: false }),
    );
    expect(production.registries).toHaveLength(0);
    expect(production.media).toBeNull();

    const development = await withTenant(runtime.db, tenantId, (tx) =>
      buildTenantAdapters(runtime, tx, tenantId, { allowFixtures: true }),
    );
    expect(development.registries.map((r) => r.descriptor.id)).toContain('fixture-registry');
    expect(development.media).not.toBeNull();
  });

  // Two first saves at once can leave two rows for one provider. A stale copy, off and without a
  // key, must not take the key from the row that is on, whichever the database returns last.
  it('uses the key of the row turned on when a provider was saved twice', async () => {
    const adapters = await adaptersWith(testDb, [
      { family: 'registry', provider: 'uk-companies-house', apiKey: 'ch-key' },
      { family: 'registry', provider: 'uk-companies-house', enabled: false },
      { family: 'screening', provider: 'opensanctions', apiKey: 'os-key' },
      { family: 'screening', provider: 'opensanctions', enabled: false },
    ]);
    expect(adapters.registries.map((r) => r.descriptor.id)).toEqual(['uk-companies-house']);
    expect(await adapters.screening.coverage()).toMatchObject({ ready: true });
  });
});

describe('who answers the decision-model questions', () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it('is the built-in rules when no model is set to judge', async () => {
    const adapters = await adaptersWith(testDb, [
      { family: 'model', provider: 'ollama', settings: { modelId: 'summary-model' } },
    ]);
    expect(adapters.decisionModel.descriptor.id).toBe('deterministic-decision');
    expect(adapters.llm.modelId).toBe('ollama:summary-model');
  });

  it('is the one model listed, alone', async () => {
    const adapters = await adaptersWith(testDb, [
      { family: 'model', provider: 'ollama', settings: { judgeModelIds: ['judge-a'] } },
    ]);
    expect(adapters.decisionModel.descriptor.id).toBe('judge:ollama:judge-a');
  });

  it('is every configured model together, Jev included, when there are two or more', async () => {
    const adapters = await adaptersWith(testDb, [
      { family: 'decision_model', provider: 'typesafe-jev', apiKey: 'test-jev-key' },
      {
        family: 'model',
        provider: 'openrouter',
        apiKey: 'test-or-key',
        settings: { judgeModelIds: ['vendor/a'] },
      },
      { family: 'model', provider: 'ollama', settings: { judgeModelIds: ['judge-b'] } },
      // Turned off, so it takes no part.
      {
        family: 'model',
        provider: 'vercel_ai_gateway',
        enabled: false,
        apiKey: 'k',
        settings: { judgeModelIds: ['x'] },
      },
    ]);
    const { decisionModel } = adapters;
    expect(decisionModel).toBeInstanceOf(ConsensusDecisionAdapter);
    expect((decisionModel as ConsensusDecisionAdapter).memberIds).toEqual([
      'typesafe-jev',
      'judge:ollama:judge-b',
      'judge:openrouter:vendor/a',
    ]);
  });

  it('keeps a model that cannot be asked in the panel, failing every question, rather than leaving it out', async () => {
    const media = { subjectName: 'Anna Eriksson', articleTitle: 't', articleSnippet: 's' };
    const noKey = await adaptersWith(testDb, [
      { family: 'model', provider: 'openrouter', settings: { judgeModelIds: ['vendor/a'] } },
    ]);
    expect(noKey.decisionModel.descriptor.id).toBe('judge:openrouter:vendor/a');
    await expect(noKey.decisionModel.judgeAdverseMedia(media)).rejects.toBeInstanceOf(
      DecisionModelUnavailableError,
    );

    const jevWithoutKey = await adaptersWith(testDb, [
      { family: 'decision_model', provider: 'typesafe-jev' },
      { family: 'model', provider: 'ollama', settings: { judgeModelIds: ['judge-b'] } },
    ]);
    expect((jevWithoutKey.decisionModel as ConsensusDecisionAdapter).memberIds).toEqual([
      'typesafe-jev',
      'judge:ollama:judge-b',
    ]);
    await expect(jevWithoutKey.decisionModel.judgeAdverseMedia(media)).rejects.toThrow(/typesafe-jev/);

    const invalidList = await adaptersWith(testDb, [
      { family: 'model', provider: 'ollama', settings: { judgeModelIds: ['a', 'a'] } },
    ]);
    expect(invalidList.decisionModel.descriptor.id).toBe('judge:ollama');
    await expect(invalidList.decisionModel.judgeAdverseMedia(media)).rejects.toBeInstanceOf(
      DecisionModelUnavailableError,
    );
  });
});

describe('a saved key that cannot be read', () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it('counts as no key, and is logged by provider without the key', async () => {
    const media = { subjectName: 'Invented Person', articleTitle: 't', articleSnippet: 's' };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const adapters = await adaptersWith(testDb, [
        { family: 'registry', provider: 'uk-companies-house', storedCredentials: 'not-a-ciphertext' },
        {
          family: 'model',
          provider: 'openrouter',
          settings: { judgeModelIds: ['vendor/a'] },
          storedCredentials: 'not-a-ciphertext',
        },
      ]);
      expect(adapters.registries).toHaveLength(0);
      await expect(adapters.decisionModel.judgeAdverseMedia(media)).rejects.toBeInstanceOf(
        DecisionModelUnavailableError,
      );

      const events = logged.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      const unreadable = events.filter((e) => e['event'] === 'provider.credentials_unreadable');
      expect(unreadable.map((e) => `${String(e['family'])}:${String(e['provider'])}`).toSorted()).toEqual([
        'model:openrouter',
        'registry:uk-companies-house',
      ]);
      expect(JSON.stringify(logged.mock.calls)).not.toContain('not-a-ciphertext');
    } finally {
      logged.mockRestore();
    }
  });
});

describe('the setup checklist and the investigation', () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    testDb = await createTestDatabase();
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  // The checklist reads the saved settings; the investigation builds adapters from them. Whatever
  // is saved, a check the checklist calls automatic has a source in the investigation, and one it
  // sends to a person has none. The workspace has no list, so only OpenSanctions can screen.
  const saved: Record<string, SavedProvider[]> = {
    nothing: [],
    'keyless registers and news': [
      { family: 'registry', provider: 'gleif' },
      { family: 'registry', provider: 'eu-vies-vat' },
      { family: 'media', provider: 'gdelt-media' },
    ],
    'Companies House without a key': [{ family: 'registry', provider: 'uk-companies-house' }],
    'Companies House with a key': [{ family: 'registry', provider: 'uk-companies-house', apiKey: 'ch-key' }],
    'hosted OpenSanctions without a key': [{ family: 'screening', provider: 'opensanctions' }],
    'hosted OpenSanctions with a key': [{ family: 'screening', provider: 'opensanctions', apiKey: 'os-key' }],
    'OpenSanctions on a server of its own': [
      { family: 'screening', provider: 'opensanctions', settings: { baseUrl: 'https://yente.example.com' } },
    ],
    'everything turned off': [
      { family: 'registry', provider: 'gleif', enabled: false },
      { family: 'media', provider: 'gdelt-media', enabled: false },
      { family: 'screening', provider: 'opensanctions', enabled: false, apiKey: 'os-key' },
    ],
  };

  for (const fixtures of [false, true]) {
    for (const [name, providers] of Object.entries(saved)) {
      it(`agree on ${name}${fixtures ? ', with development samples' : ''}`, async () => {
        const adapters = await adaptersWith(testDb, providers, fixtures);
        const setups: ProviderSetup[] = providers.map((p) => ({
          family: p.family,
          provider: p.provider,
          enabled: p.enabled ?? true,
          hasKey: Boolean(p.apiKey),
          settings: p.settings ?? {},
        }));
        const readiness = assessReadiness({
          providers: setups,
          listEntries: 0,
          models: planModels(setups),
          fixtures,
          deploymentMode: 'self_hosted',
          ipLocation: null,
        });
        const automatic = (id: 'screening' | 'registries' | 'news') =>
          readinessOf(readiness, id)?.state === 'automatic';

        expect(automatic('screening')).toBe((await adapters.screening.coverage()).ready);
        expect(automatic('registries')).toBe(adapters.registries.length > 0);
        expect(automatic('news')).toBe(adapters.media !== null);
      });
    }
  }
});
