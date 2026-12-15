import { expect, type Browser, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';
import { openBusinessCase } from './kyb-case.ts';
import { STUB_JUDGES } from './model-stub.ts';

const judges = (enabled: boolean) => ({
  family: 'model',
  provider: 'ollama',
  enabled,
  settings: { judgeModelIds: [STUB_JUDGES.wary, STUB_JUDGES.calm] },
});

/**
 * Two Ollama models judge a business case, through the instance's Ollama address, where the suite's
 * stub answers: one wary, one calm. The case shows what each answered under the possible match and
 * the activity check, and that the most cautious answer counts. Turns the models off again.
 */
export async function expectEachModelsAnswer(page: Page, browser: Browser): Promise<void> {
  expect((await page.request.put('/api/v1/providers', { data: judges(true) })).ok()).toBe(true);

  // The website does not resolve, so each model judges the activity without its text.
  await openBusinessCase(page, browser, {
    website: 'https://kestrelmoor.invalid',
    activity: 'Wholesale logistics and industrial equipment distribution',
  });
  await page.getByTestId('open-created-case').click();
  await expect(page.getByTestId('agent-recommendation-card')).toBeVisible();

  // Every possible match goes to a person; the answers say how each model read it.
  const match = page.locator('[data-testid^="possible-match-"]').first();
  const onMatch = match.locator('[data-testid^="model-answers-"]');
  await expect(onMatch).toHaveAttribute('data-agree', 'false');
  await expect(onMatch).toContainText('2 judging models differ · the most cautious answer counts');
  await expect(onMatch.getByRole('listitem').nth(0)).toContainText('judge-wary');
  await expect(onMatch.getByRole('listitem').nth(0)).toContainText('May be the same person');
  await expect(onMatch.getByRole('listitem').nth(1)).toContainText('judge-calm');
  await expect(onMatch.getByRole('listitem').nth(1)).toContainText('Likely not the same person');
  await match.scrollIntoViewIfNeeded();
  await maybeShot(page, '08-match-model-answers-desktop.png', { fullPage: false });

  // The wary model's answer sent the activity check to a person.
  await page.getByTestId('case-section-link-company').click();
  const onActivity = page.getByTestId('company-checks').locator('[data-testid^="model-answers-"]');
  await expect(onActivity).toHaveAttribute('data-agree', 'false');
  await expect(onActivity).toContainText('Does not clearly match the declared activity');
  await expect(onActivity).toContainText('Matches the declared activity');
  await maybeShot(page, '08b-activity-model-answers-desktop.png', { fullPage: false });

  await page.setViewportSize({ width: 390, height: 844 });
  await match.scrollIntoViewIfNeeded();
  await maybeShot(page, '08c-match-model-answers-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  expect((await page.request.put('/api/v1/providers', { data: judges(false) })).ok()).toBe(true);
}
