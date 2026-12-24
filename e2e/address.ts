import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';

/**
 * The person gives their home address, which a flow with proof of address or a records check asks
 * for when the business sent none. An invented address; the country is chosen by name.
 */
export async function fillHomeAddress(page: Page, shot?: string): Promise<void> {
  await expect(page.getByTestId('step-home-address')).toBeVisible();
  await expectAccessible(page, 'home address');
  // Going on without a street, a town and a country stays on the step and marks what is missing.
  await page.getByTestId('applicant-next-button').click();
  await expect(page.getByTestId('address-line1')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('address-line1')).toBeFocused();
  await expect(page.getByTestId('address-line1-error')).toHaveText('Enter your street address.');
  await expect(page.getByTestId('step-home-address')).toBeVisible();
  await page.getByTestId('address-line1').fill('1 Test Street');
  await page.getByTestId('address-city').fill('Testville');
  await page.getByTestId('address-postal-code').fill('TE1 1ST');
  await page.getByTestId('address-country').selectOption({ label: 'United Kingdom' });
  if (shot) await maybeShot(page, shot, { fullPage: false });
  await page.getByTestId('applicant-next-button').click();
  await expect(page.getByTestId('step-home-address')).toBeHidden();
  // Back on it, the saved address is shown as it was kept, and cannot be edited.
  await page.getByTestId('applicant-back-button').click();
  await expect(page.getByTestId('address-saved')).toBeVisible();
  await expect(page.getByTestId('address-line1')).toBeDisabled();
  await expect(page.getByTestId('address-line1')).toHaveValue('1 Test Street');
  await page.getByTestId('applicant-next-button').click();
  await expect(page.getByTestId('step-home-address')).toBeHidden();
}
