import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** The Data retention page says how long each policy keeps what, and an admin can run removal now. */
export async function expectRetentionPage(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/retention');
  const kyc = page.getByTestId('retention-policy-kyc-standard');
  await expect(kyc).toContainText('Photos and files the applicant sends: 90 days after they are sent.');
  // As the policies step published it.
  await expect(kyc).toContainText('2,555 days, about 7 years after the case closes.');
  await expect(page.getByTestId('retention-policy-kyb-standard')).toContainText('about the business');
  await expect(page.getByTestId('retention-closed-cases')).toContainText(
    'Closed cases holding personal data',
  );
  await page.getByTestId('run-retention-purge-button').click();
  await expect(page.getByTestId('retention-purge-queued')).toContainText('Queued.');
  await maybeShot(page, '22-retention-desktop.png', { fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(kyc).toBeVisible();
  await maybeShot(page, '23-retention-mobile.png', { fullPage: true });
}
