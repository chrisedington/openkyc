import { createDb } from './client.ts';
import { resetSecondFactor } from './second-factor.ts';

/*
 * For the server's operator, when someone has lost both their authenticator app and their recovery
 * codes. It lets them in with their first factor alone, so first make sure it is them, through a
 * channel you already trust.
 *
 *   docker compose exec web bun run packages/db/src/reset-second-factor.ts someone@example.com
 */
async function main(): Promise<void> {
  const email = process.argv[2] ?? '';
  if (!email.includes('@')) {
    console.error('Give the email address of the account: reset-second-factor.ts someone@example.com');
    process.exit(2);
  }
  const runtime = createDb(process.env['DATABASE_URL']);
  try {
    const reset = await resetSecondFactor(runtime.db, email);
    if (!reset) {
      console.error('No account has that address. Nothing was changed.');
      process.exitCode = 1;
      return;
    }
    if (!reset.removed) {
      console.log(`Account ${reset.userId} is not asked for a second factor. Nothing was changed.`);
      return;
    }
    console.log(
      `Removed the second factor from account ${reset.userId}: ${reset.sessionsEnded} session(s) ended, ` +
        `${reset.trustedBrowsersForgotten} trusted browser(s) forgotten, recorded in ${reset.workspaces} workspace(s). ` +
        'They can sign in now and set up their authenticator app again. Running this again once ' +
        'they have would remove the new one too.',
    );
  } finally {
    await runtime.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
