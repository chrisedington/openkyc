import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * The flow and questionnaire editors wait for the workspace's saved versions. One shown before them
 * started from a built-in starter whose policy the workspace does not have, so an edit made in that
 * moment could never be published. A list that cannot be read says so and offers another try.
 */
export async function editorsWaitForSavedVersions(page: Page): Promise<void> {
  // Every read of each list is held back or failed, however often the page asks, until released.
  const workflows = '**/api/v1/workflows';
  const questionnaires = '**/api/v1/questionnaires';
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(workflows, async (route) => {
    if (route.request().method() === 'GET') await held;
    await route.continue();
  });
  await page.route(questionnaires, (route) =>
    route.request().method() === 'GET' ? route.abort() : route.continue(),
  );

  await page.goto('/flows');
  await expect(page.getByTestId('workflows-loading')).toBeVisible();
  await expect(page.getByTestId('workflow-editor')).toHaveCount(0);
  await maybeShot(page, '11-0-workflows-loading-desktop.png', { fullPage: false });
  release();
  await page.unroute(workflows);
  await expect(page.getByTestId('workflow-editor')).toBeVisible();

  await page.getByTestId('flows-tab-questionnaires').click();
  await expect(page.getByTestId('questionnaires-load-error')).toBeVisible();
  await expect(page.getByTestId('questionnaire-editor')).toHaveCount(0);
  await maybeShot(page, '11-0-questionnaires-load-error-desktop.png', { fullPage: false });
  await page.unroute(questionnaires);
  await page.getByTestId('questionnaires-retry').click();
  await expect(page.getByTestId('questionnaire-editor')).toBeVisible();
  await page.getByTestId('flows-tab-workflows').click();
}
