import { expect, type Locator, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

const LOGO = new URL('./fixtures/acme-pay-logo.png', import.meta.url).pathname;

/**
 * The owner, already past step-up on Settings, gives the workspace a logo, a colour and a privacy
 * policy, watching the preview of the applicant page change. A colour too light to see is refused
 * before it is sent.
 */
export async function brandWorkspace(page: Page): Promise<void> {
  await page.getByTestId('settings-tab-workspace').click();
  const preview = page.getByTestId('workspace-preview');
  await expect(preview).toContainText('Acme Pay');
  await maybeShot(page, '13a-workspace-default-desktop.png');

  await page.getByTestId('workspace-logo-input').setInputFiles(LOGO);
  await expectLogoDrawn(page.getByTestId('workspace-logo-preview'));
  await expectLogoDrawn(preview.getByTestId('applicant-brand-logo'));

  await page.getByTestId('workspace-color').fill('#FDE68A');
  await expect(page.getByTestId('workspace-color-contrast')).toContainText('too light');
  await expect(page.getByTestId('workspace-save')).toBeDisabled();
  await page.getByTestId('workspace-swatch-1D4ED8').click();
  await expect(page.getByTestId('workspace-color-contrast')).toContainText('easy to see');

  await page.getByTestId('workspace-privacy-url').fill('https://acme-pay.example.com/privacy');
  await expect(preview).toContainText('Read Acme Pay’s privacy policy');
  await page.getByTestId('workspace-save').click();
  await expect(page.getByTestId('workspace-saved')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await maybeShot(page, '13b-workspace-branded-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '13c-workspace-branded-mobile.png');
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** The applicant page wears the workspace's logo, and its notice links the privacy policy. */
export async function expectBrandedApplicantPage(applicant: Page): Promise<void> {
  await expectLogoDrawn(applicant.getByTestId('applicant-brand-logo'));
  await applicant.getByTestId('consent-details-toggle').click();
  await expect(applicant.getByTestId('consent-privacy-policy')).toHaveAttribute(
    'href',
    'https://acme-pay.example.com/privacy',
  );
}

/** The logo decoded and painted, not just an <img> taking up room: a broken image is visible too. */
async function expectLogoDrawn(img: Locator): Promise<void> {
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth))
    .toBeGreaterThan(0);
}
