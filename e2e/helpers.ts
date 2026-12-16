import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { E2E_MAIL_LOG } from './settings.ts';
import { expectAccessible, expectScreenAnnounced } from './accessibility.ts';

const SCREENSHOT_DIR = process.env['E2E_SCREENSHOT_DIR'] ?? '';
export const fixture = (name: string) =>
  fileURLToPath(new URL(`../packages/vision/test/fixtures/${name}.jpg`, import.meta.url));

export async function maybeShot(
  page: Page,
  name: string,
  { fullPage = true }: { fullPage?: boolean } = {},
): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  // Let entrance animations and smooth scrolling finish so the picture shows the settled screen.
  await page.waitForTimeout(450);
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const y = window.scrollY;
        setTimeout(() => resolve(window.scrollY === y), 600);
      }),
  );
  await page.screenshot({ path: join(SCREENSHOT_DIR, name), fullPage });
}

export async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByTestId('tab-password').click();
  await page.getByTestId('login-email-input').fill('maya@example.com');
  await page.getByTestId('login-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('login-password-submit').click();
  await expect(page).toHaveURL(/\/cases/, { timeout: 15_000 });
}

/**
 * Agrees to the hosted flow's notice, as the applicant must before sending anything: the sentence
 * agreed to sits right above the button that agrees.
 */
export async function agreeToNotice(page: Page, shot?: string): Promise<void> {
  await expect(page.getByTestId('consent-screen')).toBeVisible();
  await expect(page.getByTestId('consent-agree')).toHaveAccessibleDescription(/^I agree that /);
  await expectAccessible(page, 'consent');
  if (shot) await maybeShot(page, shot, { fullPage: false });
  await page.getByTestId('consent-agree').click();
  await expect(page.getByTestId('consent-screen')).toBeHidden();
  await expectScreenAnnounced(page);
  await expectAccessible(page, 'first after the notice');
}

/** The mail log the server under test writes: a file locally, the container's output for the image. */
function mailLog(): string {
  const container = process.env['E2E_CONTAINER'];
  if (!container) return existsSync(E2E_MAIL_LOG) ? readFileSync(E2E_MAIL_LOG, 'utf8') : '';
  return spawnSync('docker', ['logs', container], { encoding: 'utf8' }).stdout ?? '';
}

/** The newest emailed sign-in code, once a message newer than `seen` lines has arrived. */
export async function nextSignInCode(seen: number): Promise<string> {
  let code = '';
  await expect
    .poll(() => {
      const lines = mailLog()
        .split('\n')
        .filter((l) => l.includes('"mail.log_transport"'));
      code = lines.length > seen ? (lines.at(-1)?.match(/code (\d{6})/)?.[1] ?? '') : '';
      return code;
    })
    .toMatch(/^\d{6}$/);
  return code;
}

/** How many messages the mail log holds now, to wait for the next one. */
export const mailCount = (): number =>
  mailLog()
    .split('\n')
    .filter((l) => l.includes('"mail.log_transport"')).length;

/** The proof of address step, optional in the starter workflow: it says what is read automatically. */
export async function expectOptionalProofOfAddress(page: Page): Promise<void> {
  await expect(page.getByTestId('step-poa')).toBeVisible();
  await expect(page.getByTestId('applicant-step-optional')).toHaveText('Optional');
  await expect(page.getByTestId('applicant-next-button')).toHaveText(/Skip for now/);
  await expect(page.getByTestId('capture-proof_of_address-note')).toContainText('under 5 MB');
  await maybeShot(page, '10e2-applicant-proof-of-address-mobile.png');
}
