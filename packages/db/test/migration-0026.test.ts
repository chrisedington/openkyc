import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbRuntime } from '../src/index.ts';
import { organizations, providerConfigs } from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

// Migration 0026 keeps one row per provider in a workspace before it makes that unique. Fresh test
// databases already have the unique index, so this drops it, seeds the duplicates an upgrade can
// meet, and runs the migration's statements as written.

const [DEDUPE, , UNIQUE] = readFileSync(
  new URL('../migrations/0026_one_provider_row.sql', import.meta.url),
  'utf8',
)
  .split('--> statement-breakpoint')
  .map((statement) => statement.replace(/^\s*--.*$/gm, '').trim());

let testDb: TestDatabase;
let runtime: DbRuntime;
const tenants = [`org_m26_${randomUUID().slice(0, 8)}`, `org_m26_${randomUUID().slice(0, 8)}`];

async function addProvider(
  tenantId: string,
  provider: string,
  row: { enabled: boolean; key: boolean; updated: string },
) {
  const id = `prov_m26_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(providerConfigs).values({
    id,
    tenantId,
    family: 'model',
    provider,
    enabled: row.enabled,
    encryptedCredentials: row.key ? 'sealed' : null,
    updatedAt: new Date(row.updated),
  });
  return id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  runtime = testDb.runtime;
  for (const id of tenants)
    await runtime.db.insert(organizations).values({ id, name: 'Migration 26', slug: id });
  await runtime.pool.query('DROP INDEX "provider_configs_tenant_provider_key"');
});

afterAll(async () => {
  await testDb?.drop();
});

describe('migration 0026', () => {
  it('keeps the row the pipeline used for each provider, then makes one row per provider unique', async () => {
    const [a, b] = tenants as [string, string];
    await addProvider(a, 'openrouter', { enabled: false, key: true, updated: '2026-12-10' });
    await addProvider(a, 'openrouter', { enabled: true, key: false, updated: '2026-12-12' });
    await addProvider(a, 'openrouter', { enabled: true, key: true, updated: '2026-12-01' });
    const kept = await addProvider(a, 'openrouter', { enabled: true, key: true, updated: '2026-12-05' });
    const alone = await addProvider(a, 'vercel-ai-gateway', {
      enabled: false,
      key: false,
      updated: '2026-12-01',
    });
    const other = await addProvider(b, 'openrouter', { enabled: false, key: false, updated: '2026-12-01' });

    await runtime.pool.query(DEDUPE ?? '');
    await runtime.pool.query(UNIQUE ?? '');

    const rows = await runtime.db.select({ id: providerConfigs.id }).from(providerConfigs);
    expect(rows.map((row) => row.id).sort()).toEqual([kept, alone, other].sort());
  });
});
