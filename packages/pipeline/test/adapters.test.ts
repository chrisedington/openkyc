import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { organizations, withTenant } from '@openkyc/db';
import { createTestDatabase, type TestDatabase } from '@openkyc/db/testing';
import { buildTenantAdapters, pipelineOptionsFromEnv } from '../src/index.ts';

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
