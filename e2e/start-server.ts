// Starts the API for the Playwright suite against a freshly created database, so every run
// begins from an unclaimed instance regardless of what earlier runs left behind.
import { resetE2eDatabase } from './reset-database.ts';

await resetE2eDatabase(process.env['DATABASE_URL'] ?? '');
await import('../apps/web/server/index.ts');
