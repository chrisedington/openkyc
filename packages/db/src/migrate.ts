import { createDb } from './client.ts';
import { runMigrations } from './migrations.ts';

async function main() {
  const runtime = createDb();
  try {
    await runMigrations(runtime.pool);
    console.log('migrations: database is up to date.');
  } finally {
    await runtime.close();
  }
}

main().catch((err) => {
  console.error('migrations: failed', err);
  process.exit(1);
});
