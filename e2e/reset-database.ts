// Drops and recreates the e2e database, so every run starts from an unclaimed instance.
import { Pool } from 'pg';

export async function resetE2eDatabase(databaseUrl: string): Promise<void> {
  const url = new URL(databaseUrl);
  const name = url.pathname.replace(/^\//, '');
  if (!/^openkyc_e2e[a-z0-9_]*$/.test(name)) {
    throw new Error(`Refusing to reset "${name}": the e2e database name must start with openkyc_e2e.`);
  }
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
}
