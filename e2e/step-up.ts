import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * The owner opens Settings and confirms who they are with their password. The banner also offers
 * a recent sign-in instead, for someone who has forgotten it.
 */
export async function ownerConfirmsIdentity(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(page.getByTestId('settings-page')).toBeVisible();
  await expect(page.getByTestId('step-up-confirm-button')).toBeDisabled();
  await expect(page.getByTestId('step-up-recent-sign-in')).toBeVisible();
  await maybeShot(page, '13a-step-up-desktop.png');
  await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByText('Identity confirmed for the next 5 minutes.')).toBeVisible();
  await maybeShot(page, '13-settings-security-desktop.png');
}
