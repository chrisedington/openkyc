import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** A reviewer confirms in the case page before downloading its archive. */
export async function exportAfterConfirmation(page: Page, caseId: string): Promise<void> {
  await page.goto(`/cases/${caseId}`);
  await expect(page.getByTestId('case-detail-page')).toBeVisible();
  await page.getByTestId('export-case-button').click();
  await expect(page.getByTestId('case-notice')).toContainText('Confirm it is you');
  await expect(page.getByTestId('step-up-password-input')).toBeVisible();
  await maybeShot(page, '15-case-export-confirm-desktop.png', { fullPage: false });

  await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByTestId('case-notice')).toContainText('Identity confirmed');
  const downloaded = page.waitForEvent('download');
  await page.getByTestId('export-case-button').click();
  expect((await downloaded).suggestedFilename()).toMatch(/-export\.json$/);
}
