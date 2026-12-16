import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbRuntime } from '../src/index.ts';
import { organizations, providerConfigs } from '../src/schema.ts';
import { createTestDatabase, type TestDatabase } from '../src/testing.ts';

// Migration 0026 makes one row per provider unique. Fresh test databases already have the index,
// so this drops it, seeds the duplicates an upgrade can meet, and runs the statements as written.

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
  row: { enabled: boolean; key?: string; updated: string },
) {
  const id = `prov_m26_${randomUUID().slice(0, 8)}`;
  await runtime.db.insert(providerConfigs).values({
    id,
    tenantId,
    family: 'model',
    provider,
    enabled: row.enabled,
    encryptedCredentials: row.key ?? null,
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
  it('drops only copies that are off with no key, and stops for a person on any other pair', async () => {
    const [a, b] = tenants as [string, string];
    // A copy that is off with no key goes when another row for the provider is on or has a key.
    await addProvider(a, 'openrouter', { enabled: false, updated: '2026-12-12' });
    const used = await addProvider(a, 'openrouter', {
      enabled: true,
      key: 'sealed-a',
      updated: '2026-12-01',
    });
    // Of copies that are all off with no key, the newest stays.
    await addProvider(a, 'ollama', { enabled: false, updated: '2026-12-01' });
    const newest = await addProvider(a, 'ollama', { enabled: false, updated: '2026-12-05' });
    // Two copies with keys: SQL cannot read either, so both stay and the index stops the upgrade.
    const older = await addProvider(b, 'openrouter', {
      enabled: true,
      key: 'sealed-old',
      updated: '2026-12-01',
    });
    const newer = await addProvider(b, 'openrouter', {
      enabled: true,
      key: 'sealed-new',
      updated: '2026-12-12',
    });

    await runtime.pool.query(DEDUPE ?? '');
    const left = async () =>
      (await runtime.db.select({ id: providerConfigs.id }).from(providerConfigs)).map((r) => r.id).sort();
    expect(await left()).toEqual([used, newest, older, newer].sort());
    await expect(runtime.pool.query(UNIQUE ?? '')).rejects.toThrow(/could not create unique index/);

    // The operator deletes the copy that does not work, as docs/self-hosting.md says, and the index builds.
    await runtime.db.delete(providerConfigs).where(eq(providerConfigs.id, newer));
    await runtime.pool.query(UNIQUE ?? '');
    expect(await left()).toEqual([used, newest, older].sort());
  });
});
