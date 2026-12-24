import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';
import { leavingFlowsAsksFirst } from './leave-guard.ts';

/** Confirm in the editor after a refused publish, keeping its unsaved draft. */
export async function confirmBeforePublishingFlow(page: Page): Promise<void> {
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('workflow-saved-banner-error')).toContainText('Confirm it is you');
  await expect(page.getByTestId('workflow-unpublished')).toBeVisible();
  await expect(page.getByTestId('step-up-password-input')).toBeVisible();
  await maybeShot(page, '11-flows-confirm-before-publish-desktop.png');
  await page.getByTestId('step-up-password-input').fill('OpenKycPassphrase2026!');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
  await page.getByTestId('publish-workflow-button').click();
}

/**
 * Edits that are not published stay with their flow or questionnaire while an admin looks at others,
 * the list marks them, and Discard drops them. Leaves both unchanged.
 */
async function draftsSurviveMovingAround(page: Page): Promise<void> {
  const name = page.getByTestId('workflow-name-input');
  await page.getByTestId('select-workflow-kyc-standard').click();
  const published = await name.inputValue();
  const publishButton = page.getByTestId('publish-workflow-button');
  const publishAt = await publishButton.boundingBox();
  await name.fill(`${published} (edited)`);
  await expect(page.getByTestId('workflow-unpublished')).toBeVisible();
  await expect(page.getByTestId('workflow-changed-kyc-standard')).toBeVisible();
  // The note takes a place kept for it, so Publish stays where it was.
  expect(await publishButton.boundingBox()).toEqual(publishAt);
  // Typing the published name back leaves nothing to publish.
  await name.fill(published);
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();
  await expect(page.getByTestId('workflow-changed-kyc-standard')).toHaveCount(0);
  await name.fill(`${published} (edited)`);

  await page.getByTestId('select-workflow-kyb-standard').click();
  await expect(name).not.toHaveValue(`${published} (edited)`);
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();

  const questionnaireName = page.getByTestId('questionnaire-name-input');
  await page.getByTestId('flows-tab-questionnaires').click();
  await page.getByTestId('select-questionnaire-kyb-business-profile').click();
  const questionnairePublished = await questionnaireName.inputValue();
  await questionnaireName.fill(`${questionnairePublished} (edited)`);
  await expect(page.getByTestId('questionnaire-changed-kyb-business-profile')).toBeVisible();
  await page.getByTestId('flows-tab-workflows').click();

  await page.getByTestId('select-workflow-kyc-standard').click();
  await expect(name).toHaveValue(`${published} (edited)`);
  await maybeShot(page, '11c-flows-unpublished-changes-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await name.scrollIntoViewIfNeeded();
  await maybeShot(page, '11d-flows-unpublished-changes-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('workflow-unpublished-discard').click();
  await expect(name).toHaveValue(published);
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();
  await expect(page.getByTestId('workflow-changed-kyc-standard')).toHaveCount(0);

  await page.getByTestId('flows-tab-questionnaires').click();
  await expect(questionnaireName).toHaveValue(`${questionnairePublished} (edited)`);
  await maybeShot(page, '11e-questionnaire-unpublished-changes-desktop.png', { fullPage: false });
  await page.getByTestId('questionnaire-unpublished-discard').click();
  await expect(questionnaireName).toHaveValue(questionnairePublished);
  await expect(page.getByTestId('questionnaire-unpublished')).toBeHidden();
  await expect(page.getByTestId('questionnaire-changed-kyb-business-profile')).toHaveCount(0);
  await page.getByTestId('flows-tab-workflows').click();
  await leavingFlowsAsksFirst(page);
}

/**
 * An admin renames the second flow and publishes it, then the second questionnaire, and the editor stays
 * on each with what was published.
 */
export async function publishKeepsTheEditor(page: Page): Promise<void> {
  await page.goto('/flows');
  await draftsSurviveMovingAround(page);
  await page.getByTestId('select-workflow-kyb-standard').click();
  const name = page.getByTestId('workflow-name-input');
  const renamed = `${await name.inputValue()} for trading companies`;
  await name.fill(renamed);
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('workflow-saved-banner')).toContainText(`Published ${renamed} v2`);
  await expect(name).toHaveValue(renamed);
  await expect(page.getByTestId('select-workflow-kyb-standard')).toContainText(renamed);
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();
  await expect(page.getByTestId('workflow-changed-kyb-standard')).toHaveCount(0);
  await expect(page.getByTestId('select-workflow-kyb-standard')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('select-workflow-kyc-standard')).toHaveAttribute('aria-pressed', 'false');
  await maybeShot(page, '11b-flows-published-second-desktop.png', { fullPage: false });

  await page.getByTestId('flows-tab-questionnaires').click();
  await page.getByTestId('select-questionnaire-kyb-business-profile').click();
  // With nothing changed there is nothing to publish.
  const publishQuestionnaire = page.getByTestId('publish-questionnaire-button');
  await expect(publishQuestionnaire).toBeDisabled();
  await expect(publishQuestionnaire).toHaveText(/No changes/);
  const questionnaireName = page.getByTestId('questionnaire-name-input');
  const renamedQuestionnaire = `${await questionnaireName.inputValue()} for trading companies`;
  await questionnaireName.fill(renamedQuestionnaire);
  await publishQuestionnaire.click();
  await expect(page.getByTestId('questionnaire-published')).toContainText(
    `Published ${renamedQuestionnaire} v2`,
  );
  await expect(questionnaireName).toHaveValue(renamedQuestionnaire);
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
