import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** An admin publishes the second flow and questionnaire in each list, and the editor stays on them. */
export async function publishKeepsTheEditor(page: Page): Promise<void> {
  await page.goto('/flows');
  await page.getByTestId('select-workflow-kyb-standard').click();
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('workflow-saved-banner')).toContainText('Published kyb-standard v2');
  await expect(page.getByTestId('select-workflow-kyb-standard')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('select-workflow-kyc-standard')).toHaveAttribute('aria-pressed', 'false');
  await maybeShot(page, '11b-flows-published-second-desktop.png', { fullPage: false });

  await page.getByTestId('flows-tab-questionnaires').click();
  await page.getByTestId('select-questionnaire-kyb-business-profile').click();
  await page.getByTestId('publish-questionnaire-button').click();
  await expect(page.getByTestId('questionnaire-published')).toContainText(
    'Published kyb-business-profile v2',
  );
  await expect(page.getByTestId('select-questionnaire-kyb-business-profile')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
}

/** Someone who is not an admin reads flows and policies, and is told who publishes them. */
export async function expectPublishingForAdmins(page: Page): Promise<void> {
  await page.goto('/policies');
  await expect(page.getByTestId('publish-policy-button-admins-only')).toBeVisible();
  await expect(page.getByTestId('publish-policy-button')).toHaveCount(0);
  // The rules can be read, not changed.
  await expect(page.getByTestId('policy-auto-approve')).toBeDisabled();
  await expect(page.getByTestId('policy-timeout-applicant')).toBeDisabled();
  await expect(page.getByTestId('policy-country-input')).toHaveCount(0);
  await maybeShot(page, '14g-policies-not-admin-mobile.png');
  await page.goto('/flows');
  await expect(page.getByTestId('publish-workflow-button-admins-only')).toBeVisible();
  await expect(page.getByTestId('publish-workflow-button')).toHaveCount(0);
  await expect(page.getByTestId('workflow-name-input')).toBeDisabled();
  await expect(page.getByTestId('workflow-step-id_document')).toBeDisabled();
  await maybeShot(page, '14h-flows-not-admin-mobile.png');

  // A questionnaire can be read and tried in the preview, not changed.
  await page.getByTestId('flows-tab-questionnaires').click();
  await expect(page.getByTestId('questionnaire-name-input')).toBeDisabled();
  await expect(page.locator('[data-testid^="question-label-"]').first()).toBeDisabled();
  await expect(page.locator('[data-testid^="add-field-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="remove-question-"]')).toHaveCount(0);
  await page.getByTestId('toggle-questionnaire-preview').click();
  await expect(page.getByTestId('questionnaire-live-preview')).toBeVisible();
}
