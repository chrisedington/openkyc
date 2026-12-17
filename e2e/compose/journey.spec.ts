import { expect, test } from '@playwright/test';
import { nextStep } from '../accessibility.ts';
import { fillHomeAddress } from '../address.ts';
import { agreeToNotice, fixture, maybeShot } from '../helpers.ts';

const SETUP_TOKEN = process.env['E2E_SETUP_TOKEN'] ?? '';

/**
 * docker-compose.yml as an operator runs it, in production mode: the owner claims the instance and
 * opens a KYC case, the applicant finishes it on a phone, and the worker, in its own container,
 * checks it from the files the web container stored. The specimen passport is flagged, as production
 * does for any sample document.
 */
test('the compose stack takes a KYC case from claim to review', async ({ page, browser }) => {
  expect(SETUP_TOKEN, 'E2E_SETUP_TOKEN is set by e2e/run-against-compose.ts').not.toBe('');
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup/);
  await page.goto(`/setup?token=${SETUP_TOKEN}`);
  await page.getByTestId('setup-workspace-input').fill('Acme Pay');
  await page.getByTestId('setup-name-input').fill('Maya Osei');
  await page.getByTestId('setup-email-input').fill('maya@example.com');
  await page.getByTestId('setup-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('setup-submit-button').click();
  await expect(page.getByTestId('app-shell')).toBeVisible();

  await page.getByTestId('new-case-button').click();
  await page.getByTestId('choose-kyc').click();
  await page.getByTestId('new-case-person-name').fill('Anna Maria Eriksson');
  await page.getByTestId('new-case-person-email').fill('anna.eriksson@example.com');
  await page.getByTestId('new-case-person-nationality').fill('UTO');
  await page.getByTestId('submit-new-case-button').click();
  const link = (await page.getByTestId('created-applicant-url').textContent())?.trim() ?? '';
  // The link is built from APP_URL, the address people use, not from the request.
  expect(link.startsWith(`${process.env['E2E_BASE_URL']}/verify/`)).toBe(true);

  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['camera'] });
  const applicant = await phone.newPage();
  await applicant.goto(link);
  await agreeToNotice(applicant);
  await fillHomeAddress(applicant);
  await applicant
    .getByTestId('capture-id_front-file-input')
    .setInputFiles(fixture('specimen-passport-photo'));
  await expect(applicant.getByTestId('capture-id_front-done')).toBeVisible({ timeout: 60_000 });
  await applicant.getByTestId('applicant-next-button').click();
  await applicant.getByTestId('liveness-start').click();
  await expect(applicant.getByTestId('liveness-passed')).toBeVisible({ timeout: 60_000 });
  await nextStep(applicant, 'proof of address');
  await nextStep(applicant, 'questionnaire');
  await applicant.getByTestId('q-field-employment_status').selectOption('employed');
  await applicant.getByTestId('q-opt-source_of_funds-salary').click();
  await applicant.getByTestId('q-field-expected_monthly_volume_usd').fill('4000');
  await applicant.getByTestId('q-bool-is_pep-false').click();
  await applicant.getByTestId('q-bool-us_tax_person-false').click();
  await nextStep(applicant, 'complete');
  await expect(applicant.getByTestId('applicant-complete-screen')).toBeVisible({ timeout: 30_000 });
  await phone.close();

  await page.goto('/cases');
  const row = page.locator('[data-testid^="case-row-"]', { hasText: 'Anna Maria Eriksson' });
  const reasons = row.locator('[data-testid^="queue-reasons-"]');
  await expect(reasons).toContainText('Specimen document', { timeout: 90_000 });
  await expect(page.getByTestId('agents-working-pill')).toHaveCount(0);
  await maybeShot(page, 'compose-queue-desktop.png', { fullPage: false });
  await reasons.click();
  await expect(page.getByTestId('agent-recommendation-card')).toBeVisible();
  await expect(page.getByTestId('document-comparison')).toContainText('ERIKSSON');
});
