import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { createDb, type DbRuntime } from './client.ts';
import { EnvelopeCrypto } from './crypto.ts';
import { runMigrations } from './migrations.ts';

/** Admin connection used only to create and drop throwaway test databases. */
export const TEST_DATABASE_URL =
  process.env['TEST_DATABASE_URL'] ?? 'postgres://openkyc:openkyc_dev_password@127.0.0.1:5439/openkyc';

export interface TestDatabase {
  url: string;
  runtime: DbRuntime;
  /** Closes the pool and drops the database. Call it from `afterAll`. */
  drop: () => Promise<void>;
}

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

/**
 * `pool.end()` resolves once it has asked its connections to close, not once they have. Dropping
 * the database before they go makes Postgres end them with an error the closed pool no longer
 * handles, so wait for them first (briefly: `WITH (FORCE)` still clears any that remain).
 */
async function waitForDisconnects(admin: Pool, name: string): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const { rows } = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
      [name],
    );
    if ((rows[0]?.n ?? 0) === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Creates a fresh, fully migrated database for one test file. Throws when Postgres is
 * unreachable: a database test that cannot reach its database fails rather than passing empty.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `openkyc_test_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  const admin = new Pool({ connectionString: TEST_DATABASE_URL, max: 1, connectionTimeoutMillis: 3_000 });
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } catch (error) {
    await admin.end();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Database tests need Postgres at TEST_DATABASE_URL (${new URL(TEST_DATABASE_URL).host}). ` +
        `Start it with \`docker compose -f docker-compose.dev.yml up -d\`. ${reason}`,
      { cause: error },
    );
  }

  const url = withDatabase(TEST_DATABASE_URL, name);
  const runtime = createDb(url, new EnvelopeCrypto({ primaryKey: 'test-master-key-0123456789abcdef0123' }));
  await runMigrations(runtime.pool);

  return {
    url,
    runtime,
    drop: async () => {
      await runtime.close();
      await waitForDisconnects(admin, name);
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
}
