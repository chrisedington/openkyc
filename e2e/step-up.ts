import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * The owner opens Settings after publishing. That earlier confirmation remains active here; if it
 * has expired, the banner offers another confirmation before creating a key.
 */
export async function ownerConfirmsIdentity(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(page.getByTestId('settings-page')).toBeVisible();
  if (await page.getByTestId('step-up-unlocked').isVisible()) {
    await maybeShot(page, '13-settings-security-desktop.png');
    return;
  }
  await expect(page.getByTestId('step-up-confirm-button')).toBeDisabled();
  await expect(page.getByTestId('step-up-recent-sign-in')).toBeVisible();
  await maybeShot(page, '13a-step-up-desktop.png');
  await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
  // The page reads who is signed in after the change. A read that cannot reach the server leaves
  // the page, and the confirmation, where they are rather than signing the owner out.
  await page.route('**/api/security/me', (route) => route.abort('internetdisconnected'), { times: 1 });
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByText('Identity confirmed for the next 5 minutes.')).toBeVisible();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
  await maybeShot(page, '13-settings-security-desktop.png');
}
