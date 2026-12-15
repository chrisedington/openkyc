import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * On People: a search narrows the directory to the one applicant it names, a search that matches
 * nobody says so and offers to clear it, and clearing brings everyone back.
 */
export async function searchPeople(page: Page, found: { subjectId: string }, other: { subjectId: string }) {
  const search = page.getByTestId('directory-search-input');
  await search.fill('waiting applicant');
  await expect(page.locator('[data-testid^="subject-row-"]')).toHaveCount(1);
  await expect(page.getByTestId(`subject-row-${found.subjectId}`)).toBeVisible();
  await expect(page.getByTestId('directory-count')).toHaveText('1 person matching “waiting applicant”');
  await maybeShot(page, '19a-people-search-desktop.png', { fullPage: false });

  await search.fill('Nobody By This Name');
  await expect(page.getByTestId('directory-no-match')).toContainText('No people match “Nobody By This Name”');
  await maybeShot(page, '19b-people-no-match-desktop.png', { fullPage: false });
  await page.getByTestId('directory-clear-search-empty').click();
  await expect(page.getByTestId(`subject-row-${other.subjectId}`)).toBeVisible();
  await expect(search).toHaveValue('');

  // By now the suite has opened more than one page of people: the next page adds to the list.
  const rows = page.locator('[data-testid^="subject-row-"]');
  await expect(rows).toHaveCount(50);

  // A next page that lands after a new search is dropped, not added to the search's results.
  const nextPage = /\/api\/v1\/subjects\?.*cursor=/;
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route(nextPage, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByTestId('directory-load-more').click();
  await search.fill('waiting applicant');
  await expect(rows).toHaveCount(1);
  const landed = page.waitForResponse(nextPage);
  release();
  await landed;
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(1);
  await page.unroute(nextPage);
  await search.fill('');
  await expect(rows).toHaveCount(50);

  await page.getByTestId('directory-load-more').click();
  await expect(rows.nth(50)).toBeVisible();
  await expect(page.getByTestId('directory-load-more')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await search.fill('waiting applicant');
  await expect(rows).toHaveCount(1);
  await maybeShot(page, '19c-people-search-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await search.fill('');
}
