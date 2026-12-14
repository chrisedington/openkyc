import { createDb } from './client.ts';
import { runMigrations } from './migrations.ts';

async function main() {
  const runtime = createDb();
  try {
    await runMigrations(runtime.pool);
    console.log('migrations: applied cleanly (tables, indexes, RLS policies, append-only audit trigger).');
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error('migrations: failed', err);
  process.exit(1);
});
