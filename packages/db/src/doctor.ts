import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb } from './client.ts';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function runDoctor(): Promise<void> {
  const results: CheckResult[] = [];
  const appEnv = process.env['APP_ENV'] ?? process.env['NODE_ENV'] ?? 'development';
  const appUrl = process.env['APP_URL'] ?? '';
  const authSecret = process.env['BETTER_AUTH_SECRET'] ?? process.env['AUTH_SECRET'] ?? '';
  const masterKey = process.env['OPENKYC_MASTER_KEY'] ?? process.env['KMS_LOCAL_MASTER_KEY'] ?? '';
  const dbUrl = process.env['DATABASE_URL'] ?? '';

  results.push({
    name: 'APP_URL configured',
    ok: Boolean(appUrl && /^https?:\/\//.test(appUrl)),
    detail: appUrl || 'Not set (required in production)',
  });

  if (appEnv === 'production') {
    results.push({
      name: 'Production HTTPS APP_URL',
      ok: appUrl.startsWith('https://'),
      detail: appUrl.startsWith('https://') ? 'HTTPS enabled' : 'Production should serve over HTTPS',
    });
  }

  results.push({
    name: 'BETTER_AUTH_SECRET strength',
    ok: authSecret.length >= 32 && !authSecret.startsWith('replace_with_'),
    detail: authSecret.length >= 32 ? `${authSecret.length} chars` : 'Must be at least 32 random chars',
  });

  results.push({
    name: 'OPENKYC_MASTER_KEY strength',
    ok: masterKey.length >= 32 && !masterKey.startsWith('replace_with_'),
    detail: masterKey.length >= 32 ? `${masterKey.length} chars` : 'Must be at least 32 random chars',
  });

  results.push({
    name: 'DATABASE_URL configured',
    ok: Boolean(dbUrl),
    detail: dbUrl ? 'Configured' : 'Not set',
  });

  if (dbUrl) {
    const runtime = createDb(dbUrl);
    try {
      const ping = await runtime.pool.query("SELECT current_setting('server_version') AS version");
      results.push({
        name: 'PostgreSQL reachable',
        ok: true,
        detail: `PostgreSQL ${String((ping.rows[0] as { version: string }).version)}`,
      });

      const applied = await runtime.pool
        .query(`SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations`)
        .then((r) => Number((r.rows[0] as { count: number }).count))
        .catch(() => 0);
      const expected = (
        JSON.parse(
          readFileSync(fileURLToPath(new URL('../migrations/meta/_journal.json', import.meta.url)), 'utf8'),
        ) as { entries: unknown[] }
      ).entries.length;
      results.push({
        name: 'Database migrations applied',
        ok: applied === expected,
        detail: `${applied} of ${expected} migrations applied${applied === expected ? '' : ' (run pnpm db:migrate)'}`,
      });

      const trig = await runtime.pool.query(
        `SELECT count(*)::int AS count FROM pg_trigger WHERE tgname = 'audit_events_no_update'`,
      );
      const trigCount = Number((trig.rows[0] as { count: number }).count);
      results.push({
        name: 'Append-only audit trigger active',
        ok: trigCount >= 1,
        detail: trigCount >= 1 ? 'audit_events_no_update installed' : 'Missing trigger (run db:migrate)',
      });
    } catch (err) {
      results.push({
        name: 'PostgreSQL reachable',
        ok: false,
        detail: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      await runtime.close();
    }
  }

  let failures = 0;
  for (const r of results) {
    const badge = r.ok ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${r.name}: ${r.detail}`);
    if (!r.ok) failures += 1;
  }

  if (failures > 0) {
    process.exit(1);
  }
}

runDoctor().catch((err) => {
  console.error(err);
  process.exit(1);
});
