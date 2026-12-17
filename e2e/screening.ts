import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

const matchLinkTo = (page: Page, casePath: string) => page.locator(`a[href="${casePath}#section-screening"]`);

/** From the screening queue to the case on screen: its match opens the case at its screening section. */
export async function openMatchFromQueue(page: Page) {
  const casePath = new URL(page.url()).pathname;
  await page.goto('/screening');
  await expect(page.getByTestId('screening-view-open')).toHaveAttribute('aria-pressed', 'true');
  const match = matchLinkTo(page, casePath).first();
  await expect(match).toContainText('Needs a person');
  await maybeShot(page, '05a-screening-queue-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '05b-screening-queue-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  await match.click();
  await expect(page).toHaveURL(`${casePath}#section-screening`);
  await expect(page.getByTestId('case-section-screening')).toBeInViewport();
}

/** Once someone resolves it, the match leaves the queue for Resolved, with what they decided. */
export async function expectResolvedInQueue(page: Page) {
  const casePath = new URL(page.url()).pathname;
  await page.goto('/screening');
  await expect(page.getByTestId('screening-list')).toHaveAttribute('aria-busy', 'false');
  await expect(matchLinkTo(page, casePath)).toHaveCount(0);
  // With nothing else open, the queue says what it is for and points at what was resolved.
  const empty = page.getByTestId('screening-empty');
  if (await empty.isVisible()) {
    await expect(page.getByTestId('screening-queue-page')).toContainText(
      'Review each open match before approving its case.',
    );
    await expect(empty).toContainText('No matches ready to resolve');
    await expect(empty).toContainText('Other unresolved matches remain on their case pages.');
    await expect(page.getByTestId('screening-show-other')).toHaveText('See resolved matches');
    await maybeShot(page, '05c-screening-empty-desktop.png', { fullPage: false });
  }
  await page.getByTestId('screening-view-resolved').click();
  await expect(page).toHaveURL(/\/screening\?view=resolved$/);
  await expect(matchLinkTo(page, casePath).first()).toContainText('Not a match');
  await maybeShot(page, '05d-screening-resolved-desktop.png', { fullPage: false });
  await page.goto(casePath);
  await expect(page.getByTestId('case-subject-name')).toBeVisible();
}
