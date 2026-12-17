import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';
import { leavingPoliciesAsksFirst } from './leave-guard.ts';

/** An admin changes a time limit by typing, and the countries the policy marks high risk. */
async function editLimitsAndCountries(page: Page): Promise<void> {
  const applicant = page.getByTestId('policy-timeout-applicant');
  await applicant.clear();
  await applicant.pressSequentially('0');
  await expect(page.getByTestId('policy-timeout-applicant-error')).toHaveText('At least 1 hour.');
  await expect(page.getByTestId('publish-policy-button')).toBeDisabled();
  await applicant.scrollIntoViewIfNeeded();
  await maybeShot(page, '16a-policy-invalid-desktop.png', { fullPage: false });
  await applicant.clear();
  await applicant.pressSequentially('72');
  await expect(page.getByTestId('policy-timeout-applicant-error')).toHaveCount(0);
  await expect(page.getByText('3 days')).toBeVisible();

  const country = page.getByTestId('policy-country-input');
  await country.fill('irn');
  await country.press('Enter');
  await expect(page.getByTestId('policy-country-error')).toHaveText('IR is already on the list.');
  await country.fill('cub');
  await country.press('Enter');
  await expect(page.getByTestId('policy-country-CU')).toContainText('Cuba');
  await page.getByTestId('policy-country-remove-MM').click();
  await expect(page.getByTestId('policy-country-MM')).toHaveCount(0);

  // A draft stays while another policy is open.
  await expect(page.getByTestId('policy-edited-kyc-standard')).toBeVisible();
  await page.getByTestId('select-policy-kyb-standard').click();
  await expect(page.getByTestId('publish-policy-button')).toHaveText(/No changes/);
  await page.getByTestId('select-policy-kyc-standard').click();
  await expect(applicant).toHaveValue('72');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('policy-country-CU').scrollIntoViewIfNeeded();
  await maybeShot(page, '16c-policy-unpublished-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await leavingPoliciesAsksFirst(page, 'KYC Standard');
}

/**
 * With no model set up, the rule that asks for two or more judging models says every case would wait
 * for a person, and links to Providers. Leaves the rule off.
 */
async function consensusNeedsModels(page: Page): Promise<void> {
  const rule = page.getByTestId('policy-require-consensus');
  const judges = page.getByTestId('policy-judging-models');
  await expect(rule).not.toBeChecked();
  await expect(judges).toHaveAttribute('data-enough', 'false');
  await expect(judges).toHaveText(/^No model can judge; the built-in rules do\./);
  await rule.check();
  await expect(judges).toHaveAttribute('data-short', 'true');
  await expect(judges).toHaveText(/^No model can judge, so every case waits for a person\./);
  const link = page.getByTestId('policy-judging-models-link');
  await expect(link).toHaveAttribute('href', '/providers');
  // Providers opens in another tab, so the unpublished rule stays.
  await expect(link).toHaveAttribute('target', '_blank');
  await rule.scrollIntoViewIfNeeded();
  await maybeShot(page, '16d-policy-consensus-no-models-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await rule.scrollIntoViewIfNeeded();
  await maybeShot(page, '16e-policy-consensus-no-models-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await rule.uncheck();
}

/**
 * An admin lets the business decline through the API, keeps closed cases' data for seven years,
 * gives the applicant three days, changes the high-risk countries and publishes the policy. The page
 * keeps the choices, and a case opened afterwards is held to the version just published.
 */
export async function allowApiDeclines(page: Page): Promise<void> {
  await page.goto('/policies');
  await expect(page.getByTestId('policies-page')).toBeVisible();
  await expect(page.getByTestId('publish-policy-button')).toBeDisabled();
  const trustLiveness = page.getByTestId('policy-trust-liveness');
  await expect(trustLiveness).not.toBeChecked();
  await trustLiveness.scrollIntoViewIfNeeded();
  await maybeShot(page, '16-default-liveness-review-desktop.png', { fullPage: false });
  const declines = page.getByTestId('policy-api-decisions');
  const approvals = page.getByTestId('policy-api-approvals');
  await expect(declines).not.toBeChecked();
  // Approving through the API is a second choice, open only once declines are allowed.
  await expect(approvals).toBeDisabled();
  await declines.check();
  await expect(approvals).toBeEnabled();
  await expect(approvals).not.toBeChecked();
  await page.getByTestId('policy-retention-closed').fill('2555');
  await consensusNeedsModels(page);
  await editLimitsAndCountries(page);
  await page.getByTestId('publish-policy-button').click();
  await expect(page.getByTestId('policy-published-error')).toContainText('Confirm it is you');
  await expect(page.getByTestId('policy-edited-kyc-standard')).toBeVisible();
  await expect(page.getByTestId('step-up-password-input')).toBeVisible();
  await maybeShot(page, '16-policy-confirm-before-publish-desktop.png');
  await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
  await page.getByTestId('publish-policy-button').click();
  const published = page.getByText(/Published kyc-standard v(\d+)\. New cases use it/);
  await expect(published).toBeVisible();
  const version = /v(\d+)/.exec((await published.textContent()) ?? '')?.[1];
  await maybeShot(page, '16-policy-api-decisions-desktop.png');

  await page.reload();
  await expect(page.getByTestId('policy-api-decisions')).toBeChecked();
  await expect(page.getByTestId('policy-api-approvals')).not.toBeChecked();
  await expect(page.getByTestId('policy-retention-closed')).toHaveValue('2555');
  await expect(page.getByTestId('policy-timeout-applicant')).toHaveValue('72');
  await expect(page.getByTestId('policy-country-CU')).toBeVisible();
  await expect(page.getByTestId('policy-country-MM')).toHaveCount(0);
  await expect(page.getByTestId('publish-policy-button')).toBeDisabled();
  // The list holds each policy once, at its newest version.
  await expect(page.getByTestId('select-policy-kyc-standard')).toHaveCount(1);
  await expect(page.getByTestId('select-policy-kyc-standard')).toContainText(`v${version}`);

  const opened = await page.request.post('/api/v1/cases', {
    data: {
      subjectType: 'person',
      person: { fullName: 'Invented Applicant After Publishing', nationality: 'UTO' },
    },
  });
  expect(opened.status()).toBe(201);
  const { id } = (await opened.json()) as { id: string };
  await page.goto(`/cases/${id}`);
  await expect(page.getByTestId('case-policy-version')).toHaveText(`kyc-standard v${version}`);
  await maybeShot(page, '16b-case-after-publishing-desktop.png', { fullPage: false });
}
