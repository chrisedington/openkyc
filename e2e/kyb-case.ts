import { expect, type Browser, type Page } from '@playwright/test';
import { nextStep } from './accessibility.ts';
import { agreeToNotice } from './helpers.ts';

/** The id Kestrelmoor's browser keeps in its storage, where the applicant page puts one. */
const KESTRELMOOR_DEVICE_ID = '5f0c1a52-3b7e-4c7d-9a41-0d2e6b8f4c13';

/**
 * Opens a business case for Kestrelmoor Trading Ltd (fixture 99481736, owned through Vossmeer Holdings
 * B.V.) from the console, and completes its hosted flow as the applicant would, in a browser of its
 * own. Given a website and what the company does, the business gives both, and the activity is
 * checked against the website. Leaves the console on the new-case dialog, with the link to the case.
 */
export async function openBusinessCase(
  page: Page,
  browser: Browser,
  options: { website?: string; activity?: string } = {},
) {
  await page.getByTestId('new-case-button').click();
  await expect(page.getByTestId('new-case-modal')).toBeVisible();
  await page.getByTestId('choose-kyb').click();
  await page.getByTestId('new-case-business-name').fill('Kestrelmoor Trading Ltd');
  await page.getByTestId('new-case-business-reg').fill('99481736');
  // Where the company is registered is chosen, never assumed.
  await expect(page.getByTestId('new-case-business-jurisdiction')).toHaveValue('');
  await page.getByTestId('new-case-business-jurisdiction').fill('GB');
  await page.getByTestId('submit-new-case-button').click();

  const applicantUrlEl = page.getByTestId('created-applicant-url');
  await expect(applicantUrlEl).toBeVisible();
  const applicantUrl = (await applicantUrlEl.textContent())?.trim() ?? '';
  expect(applicantUrl).toContain('/verify/');

  // The applicant's browser shares nothing with the console's. It is the one browser the business
  // uses each time, so every case after its first is noticed as sent from a device seen before.
  const applicantCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await applicantCtx.addInitScript((id) => localStorage.setItem('openkyc.device', id), KESTRELMOOR_DEVICE_ID);
  const applicant = await applicantCtx.newPage();
  await applicant.goto(applicantUrl);
  await agreeToNotice(applicant);
  await expect(applicant.getByTestId('step-company-details')).toBeVisible();

  // The registry fills in the company; the business says what it does.
  await applicant.getByTestId('applicant-registry-lookup').click();
  if (options.website) await applicant.getByTestId('kyb-website-input').fill(options.website);
  if (options.activity) await applicant.getByTestId('kyb-activity-input').fill(options.activity);
  await nextStep(applicant, 'ownership');

  await expect(applicant.getByTestId('step-ownership')).toBeVisible();
  await expect(applicant.getByText('Amara Okafor')).toBeVisible();
  await nextStep(applicant, 'corporate documents');

  await expect(applicant.getByTestId('step-corp-docs')).toBeVisible();
  await applicant.getByTestId('capture-corporate_document-file-input').setInputFiles({
    name: 'certificate-of-incorporation.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% Fictional certificate for an invented company\n%%EOF\n'),
  });
  await expect(applicant.getByTestId('capture-corporate_document-done')).toBeVisible();
  await nextStep(applicant, 'questionnaire');

  await expect(applicant.getByTestId('step-questionnaire')).toBeVisible();
  await applicant.getByTestId('q-field-industry').selectOption('logistics');
  await applicant.getByTestId('q-field-operating_countries').fill('GB, NL, DE');
  await applicant.getByTestId('q-field-expected_annual_volume_usd').fill('250000');
  await applicant.getByTestId('q-bool-regulated_entity-false').click();
  await nextStep(applicant, 'complete');

  await expect(applicant.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 20_000 });
  await applicantCtx.close();
}
