// Starts the API for the Playwright suite against a freshly created database, so every run
// begins from an unclaimed instance regardless of what earlier runs left behind.
import { appendFileSync, writeFileSync } from 'node:fs';
import { resetE2eDatabase } from './reset-database.ts';
import { E2E_MAIL_LOG } from './settings.ts';

// Outside production the log mailer prints the start of each message. Keep those lines where the
// suite can read a sign-in code, as a person would read their inbox.
writeFileSync(E2E_MAIL_LOG, '');
const info = console.info.bind(console);
console.info = (...args: unknown[]) => {
  info(...args);
  const [line] = args;
  if (typeof line === 'string' && line.includes('"mail.log_transport"'))
    appendFileSync(E2E_MAIL_LOG, `${line}\n`);
};

await resetE2eDatabase(process.env['DATABASE_URL'] ?? '');
await import('../apps/web/server/index.ts');
// Webhooks, timers and retention run in the worker. Production runs it in its own container; here
// it shares the process, so the suite sees deliveries as a business would.
const { startWorker } = await import('../apps/worker/src/index.ts');
void startWorker();
