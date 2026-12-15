import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool } from 'pg';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));

// Arbitrary constant: every process that migrates takes the same session lock,
// so the web and worker containers starting together cannot race.
const MIGRATION_LOCK_ID = 7_403_912;

/**
 * Applies the versioned SQL migrations in `packages/db/migrations` that this database has
 * not seen yet. Generate new ones with `pnpm --filter @openkyc/db db:generate` after changing
 * the schema; never edit a migration that has shipped.
 */
export async function runMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    client.release();
  }
}
