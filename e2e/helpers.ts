import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';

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

/** Reads the hosted flow's notice and agrees to it, as the applicant must before sending anything. */
export async function agreeToNotice(page: Page, shot?: string): Promise<void> {
  await expect(page.getByTestId('consent-screen')).toBeVisible();
  await expect(page.getByTestId('consent-agree')).toBeDisabled();
  if (shot) await maybeShot(page, shot, { fullPage: false });
  await page.getByTestId('consent-checkbox').check();
  await page.getByTestId('consent-agree').click();
  await expect(page.getByTestId('consent-screen')).toBeHidden();
}
