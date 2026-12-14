import { eq, sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { EnvelopeCrypto } from './crypto.ts';
import * as schema from './schema.ts';

export type OpenKycDb = NodePgDatabase<typeof schema>;

export interface DbRuntime {
  pool: Pool;
  db: OpenKycDb;
  crypto: EnvelopeCrypto;
  close: () => Promise<void>;
}

export function createDb(connectionString?: string, crypto?: EnvelopeCrypto): DbRuntime {
  const url =
    connectionString ?? process.env['DATABASE_URL'] ?? 'postgres://openkyc:openkyc@127.0.0.1:5439/openkyc';
  const pool = new Pool({
    connectionString: url,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool, { schema });
  const envelope = crypto ?? new EnvelopeCrypto();
  return {
    pool,
    db,
    crypto: envelope,
    close: async () => {
      await pool.end();
    },
  };
}

export type TenantTx = Parameters<Parameters<OpenKycDb['transaction']>[0]>[0];

/**
 * Executes a tenant-scoped database transaction with PostgreSQL Row-Level Security
 * context bound via `SET LOCAL app.current_tenant_id`.
 */
export async function withTenant<T>(
  db: OpenKycDb,
  tenantId: string,
  fn: (tx: TenantTx) => Promise<T>,
): Promise<T> {
  if (!tenantId || tenantId.trim().length === 0) {
    throw new Error('withTenant requires a non-empty tenantId from the server session.');
  }
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

export async function getOrCreateTenantDek(
  tx: TenantTx | OpenKycDb,
  crypto: EnvelopeCrypto,
  tenantId: string,
): Promise<Buffer> {
  const existing = await tx
    .select()
    .from(schema.tenantKeys)
    .where(eq(schema.tenantKeys.tenantId, tenantId))
    .limit(1);

  const row = existing[0];
  if (row) {
    return crypto.unwrapDek(tenantId, row.wrappedDek);
  }

  const { dek, wrappedDek } = crypto.generateWrappedDek(tenantId);
  await tx.insert(schema.tenantKeys).values({ tenantId, wrappedDek, keyVersion: 1 }).onConflictDoNothing();

  const reload = await tx
    .select()
    .from(schema.tenantKeys)
    .where(eq(schema.tenantKeys.tenantId, tenantId))
    .limit(1);
  if (reload[0]) {
    return crypto.unwrapDek(tenantId, reload[0].wrappedDek);
  }
  return dek;
}
