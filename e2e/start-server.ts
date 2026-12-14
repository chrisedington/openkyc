// Starts the API for the Playwright suite against a freshly created database, so every run
// begins from an unclaimed instance regardless of what earlier runs left behind.
import { Pool } from 'pg';

const url = new URL(process.env['DATABASE_URL'] ?? '');
const name = url.pathname.replace(/^\//, '');
if (!/^openkyc_e2e[a-z0-9_]*$/.test(name)) {
  throw new Error(`Refusing to reset "${name}": the e2e database name must start with openkyc_e2e.`);
}

const adminUrl = new URL(url);
adminUrl.pathname = '/postgres';
const admin = new Pool({ connectionString: adminUrl.toString(), max: 1 });
await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${name}`);
await admin.end();

await import('../apps/web/server/index.ts');
