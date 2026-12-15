import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbRuntime } from '../src/index.ts';
import { organizations, providerConfigs } from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

// Migration 0023 drops the address a workspace saved on a text model, with anything else beyond
// its summary model and judging models. Fresh test databases hold no providers when it runs, so
// this seeds the rows an upgrade meets and runs the statement as written.

const STATEMENT = readFileSync(
  new URL('../migrations/0023_model_settings_without_address.sql', import.meta.url),
  'utf8',
)
  .replace(/^\s*--.*$/gm, '')
  .trim();

let testDb: TestDatabase;
let runtime: DbRuntime;
const tenantId = `org_m23_${randomUUID().slice(0, 8)}`;

async function addProvider(family: string, provider: string, settings: Record<string, unknown>) {
  const id = `prov_m23_${randomUUID().slice(0, 8)}`;
  await runtime.db
    .insert(providerConfigs)
    .values({ id, tenantId, family, provider, enabled: true, settings });
  return id;
}

const settingsOf = async (id: string) =>
  (await runtime.db.select().from(providerConfigs).where(eq(providerConfigs.id, id)))[0]?.settings;

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  await runtime.db.insert(organizations).values({ id: tenantId, name: 'Migration 23', slug: tenantId });
});

afterAll(async () => {
  await testDb?.drop();
});

describe('migration 0023', () => {
  it('keeps a text model’s summary and judging models, and drops its address and anything else', async () => {
    const ollama = await addProvider('model', 'ollama', {
      modelId: 'llama3.2',
      judgeModelIds: ['judge-a', 'judge-b'],
      baseUrl: 'http://models.internal:11434/v1',
    });
    const addressOnly = await addProvider('model', 'openrouter', { baseUrl: 'http://elsewhere.internal' });
    const yente = await addProvider('screening', 'opensanctions', { baseUrl: 'http://yente.internal' });

    await runtime.pool.query(STATEMENT);

    expect(await settingsOf(ollama)).toEqual({ modelId: 'llama3.2', judgeModelIds: ['judge-a', 'judge-b'] });
    expect(await settingsOf(addressOnly)).toEqual({});
    // A screening server's address is the workspace's to choose, and outbound checks cover it.
    expect(await settingsOf(yente)).toEqual({ baseUrl: 'http://yente.internal' });
  });
});
