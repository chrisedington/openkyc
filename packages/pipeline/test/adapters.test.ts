import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConsensusDecisionAdapter } from '@openkyc/adapters';
import { getOrCreateTenantDek, organizations, providerConfigs, withTenant } from '@openkyc/db';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { buildTenantAdapters, pipelineOptionsFromEnv } from '../src/index.ts';

interface SavedProvider {
  family: string;
  provider: string;
  enabled?: boolean;
  settings?: Record<string, unknown>;
  apiKey?: string;
}

// A workspace of its own with these providers saved, and the adapters an investigation would use.
async function adaptersWith(testDb: TestDatabase, providers: SavedProvider[]) {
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
        encryptedCredentials: p.apiKey
          ? runtime.crypto.encryptJson(dek, tenantId, { apiKey: p.apiKey })
          : null,
      });
    }
    return buildTenantAdapters(runtime, tx, tenantId, { allowFixtures: false });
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

  it('fails rather than judging with fewer models than listed', async () => {
    await expect(
      adaptersWith(testDb, [
        { family: 'model', provider: 'openrouter', settings: { judgeModelIds: ['vendor/a'] } },
      ]),
    ).rejects.toThrow(/no API key/);
    await expect(
      adaptersWith(testDb, [
        { family: 'model', provider: 'ollama', settings: { judgeModelIds: ['a', 'a'] } },
      ]),
    ).rejects.toThrow(/not valid/);
  });
});
