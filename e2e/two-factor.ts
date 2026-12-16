import { createHmac } from 'node:crypto';
import { expect, type Browser, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

const PERIOD_MS = 30_000;

/** Whoever signs in by password in these steps. */
export interface PasswordAccount {
  email: string;
  password: string;
}

/** The 6-digit code an authenticator app shows for a base32 secret at `at` (RFC 6238, SHA-1). */
function totp(secret: string, at: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of secret.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / PERIOD_MS)));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = (hmac.at(-1) ?? 0) & 0xf;
  return String(hmac.readUInt32BE(offset) & 0x7fffffff)
    .slice(-6)
    .padStart(6, '0');
}

/** Signs in with the password in a new browser, up to the second step. */
async function passwordSignIn(browser: Browser, account: PasswordAccount): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto('/login');
  await page.getByTestId('tab-password').click();
  await page.getByTestId('login-email-input').fill(account.email);
  await page.getByTestId('login-password-input').fill(account.password);
  await page.getByTestId('login-password-submit').click();
  await expect(page.getByTestId('two-factor-step')).toBeVisible();
  return page;
}

/**
 * Someone signed in with a password turns on an authenticator app, then signs in once without it,
 * with a recovery code, and once with a code from it, trusting that browser to skip the step.
 */
export async function turnOnTwoFactor(page: Page, browser: Browser, account: PasswordAccount): Promise<void> {
  await page.goto('/settings');
  await expect(page.getByTestId('two-factor-status')).toHaveText('Off');
  await page.getByTestId('two-factor-set-up').click();
  await expect(page.getByTestId('two-factor-password-input')).toBeFocused();
  await maybeShot(page, 'cloud-two-factor-password.png');
  await page.getByTestId('two-factor-password-input').fill(account.password);
  const enabled = page.waitForResponse((r) => r.url().endsWith('/api/auth/two-factor/enable'));
  await page.getByTestId('two-factor-confirm').click();
  const { totpURI, backupCodes } = (await (await enabled).json()) as {
    totpURI: string;
    backupCodes: string[];
  };
  const secret = new URL(totpURI).searchParams.get('secret') ?? '';
  await expect(page.getByTestId('two-factor-backup-codes')).toContainText(backupCodes[0] ?? '');
  await maybeShot(page, 'cloud-two-factor-setup.png');
  const activatedAt = Date.now();
  await page.getByTestId('two-factor-code-input').fill(totp(secret, activatedAt));
  await page.getByTestId('two-factor-activate').click();
  await expect(page.getByTestId('two-factor-status')).toHaveText('On');
  await maybeShot(page, 'cloud-two-factor-on.png');

  // Without the app: a recovery code signs in once.
  const recovery = await passwordSignIn(browser, account);
  await expect(recovery.getByTestId('two-factor-trust-browser')).not.toBeChecked();
  await recovery.getByTestId('two-factor-use-recovery').click();
  await maybeShot(recovery, 'cloud-two-factor-recovery.png');
  await recovery.getByTestId('totp-code-input').fill(backupCodes[0] ?? '');
  await recovery.getByTestId('totp-submit-button').click();
  await expect(recovery).toHaveURL(/\/cases/);
  await recovery.context().close();

  // With the app, from a code of a later period than the one that turned it on.
  const nextPeriod = (Math.floor(activatedAt / PERIOD_MS) + 1) * PERIOD_MS;
  if (Date.now() < nextPeriod) await page.waitForTimeout(nextPeriod - Date.now() + 500);
  const withApp = await passwordSignIn(browser, account);
  await withApp.getByTestId('totp-code-input').fill(totp(secret, Date.now()));
  await withApp.getByTestId('two-factor-trust-browser').check();
  await withApp.getByTestId('totp-submit-button').click();
  await expect(withApp).toHaveURL(/\/cases/);

  // A browser trusted at the second step skips it next time, signed out or not.
  await withApp.getByTestId('sign-out-button').click();
  await expect(withApp).toHaveURL(/\/login/);
  await withApp.getByTestId('tab-password').click();
  await withApp.getByTestId('login-email-input').fill(account.email);
  await withApp.getByTestId('login-password-input').fill(account.password);
  await withApp.getByTestId('login-password-submit').click();
  await expect(withApp).toHaveURL(/\/cases/);
  await withApp.context().close();
}

/**
 * Someone without a password, confirmed in the banner on Settings, sets up an authenticator app
 * with a code from it. Turning it on gives her a new session, so making new recovery codes asks her
 * to confirm again. She then turns it off, so the rest of her journey signs in without it.
 */
export async function setUpWithoutPassword(page: Page): Promise<void> {
  await expect(page.getByTestId('two-factor-status')).toHaveText('Off');
  // A dropped connection says so, and leaves the card ready to try again.
  await page.route('**/api/auth/two-factor/enable', (route) => route.abort('internetdisconnected'), {
    times: 1,
  });
  await page.getByTestId('two-factor-set-up').click();
  await expect(page.getByTestId('two-factor-error')).toContainText('could not be reached');
  await expect(page.getByTestId('two-factor-set-up')).toBeEnabled();
  await maybeShot(page, '14h-two-factor-offline-mobile.png');
  const enabled = page.waitForResponse((r) => r.url().endsWith('/api/auth/two-factor/enable'));
  await page.getByTestId('two-factor-set-up').click();
  const { totpURI, backupCodes } = (await (await enabled).json()) as {
    totpURI: string;
    backupCodes: string[];
  };
  const secret = new URL(totpURI).searchParams.get('secret') ?? '';
  await expect(page.getByTestId('two-factor-password-input')).toHaveCount(0);
  await expect(page.getByTestId('two-factor-secret')).toHaveText(secret.match(/.{1,4}/g)?.join(' ') ?? '');
  await expect(page.getByTestId('two-factor-backup-codes')).toContainText(backupCodes[0] ?? '');
  await maybeShot(page, '14h-two-factor-scan-mobile.png');
  await page.getByTestId('two-factor-code-input').fill(totp(secret, Date.now()));
  await page.getByTestId('two-factor-activate').click();
  await expect(page.getByTestId('two-factor-status')).toHaveText('On');
  await expect(page.getByTestId('two-factor-new-codes')).toBeFocused();
  await maybeShot(page, '14h-two-factor-on-mobile.png');

  // Turning it on replaced her session, so her confirmation went with the old one.
  await page.getByTestId('two-factor-new-codes').click();
  await expect(page.getByTestId('two-factor-error')).toContainText('Confirm it is you first');
  await expect(page.getByTestId('two-factor-confirm-first')).toHaveCount(0);
  await expect(page.getByTestId('step-up-confirm-button')).toBeFocused();
  await maybeShot(page, '14h-two-factor-confirm-first-mobile.png');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
  await page.getByTestId('two-factor-new-codes').click();
  await expect(page.getByTestId('two-factor-codes-done')).toBeVisible();
  await expect(page.getByTestId('two-factor-backup-codes')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('two-factor-backup-codes')).not.toContainText(backupCodes[0] ?? '');
  await maybeShot(page, '14h-two-factor-new-codes-mobile.png', { fullPage: false });
  await page.getByTestId('two-factor-codes-done').click();
  await expect(page.getByTestId('two-factor-new-codes')).toBeFocused();

  await page.getByTestId('two-factor-turn-off').click();
  await expect(page.getByTestId('two-factor-confirm')).toHaveText('Turn off');
  await maybeShot(page, '14h-two-factor-turn-off-mobile.png', { fullPage: false });
  await page.getByTestId('two-factor-confirm').click();
  await expect(page.getByTestId('two-factor-status')).toHaveText('Off');
  await expect(page.getByTestId('two-factor-set-up')).toBeFocused();
}
