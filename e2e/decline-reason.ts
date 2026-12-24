import { expect, type Browser, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';
import { openBusinessCase } from './kyb-case.ts';

const radios = (page: Page) => page.locator('[data-testid^="decline-reason-"][type="radio"]');

const openCaseInReview = async (page: Page, browser: Browser) => {
  await page.goto('/cases');
  await openBusinessCase(page, browser);
  await page.getByTestId('open-created-case').click();
  await expect(page.getByTestId('agent-recommendation-card')).toBeVisible();
};

/**
 * A reviewer declines a business case. The decline asks what the applicant can be told, from the
 * reasons that fit a business, and shows the sentence the business's system receives; the declined
 * case says which it was.
 */
export async function declineWithAReason(page: Page, browser: Browser): Promise<void> {
  await openCaseInReview(page, browser);
  // The business's browser has sent cases before. That makes this one high risk, so its decline
  // waits for a second reviewer.
  await expect(page.getByTestId('device-duplicate-cases')).toBeVisible();
  await page.getByTestId('decline-case-button').click();
  const composer = page.getByTestId('decision-composer');
  await expect(composer).toHaveAttribute('data-mode', 'decline');
  await expect(radios(page)).toHaveCount(6);
  await expect(page.getByTestId('decline-reason-SELFIE_MISMATCH')).toHaveCount(0);
  // The picker comes first, so it has the focus the composer opens with.
  await expect(radios(page).first()).toBeFocused();
  await page
    .getByTestId('decision-reason-input')
    .fill('The ownership chain stops at a holding company whose owners we could not see.');
  // The written reason alone is not enough: the applicant's reason is still to pick.
  await expect(page.getByTestId('confirm-decision-button')).toBeDisabled();
  await expect(page.getByTestId('decline-reason-preview')).toContainText('Pick one');
  await maybeShot(page, '25-decline-reason-empty-desktop.png', { fullPage: false });

  await page.locator('label', { has: page.getByTestId('decline-reason-OWNERSHIP_UNCLEAR') }).click();
  await expect(page.getByTestId('decline-reason-OWNERSHIP_UNCLEAR')).toBeChecked();
  await expect(page.getByTestId('decline-reason-preview')).toContainText(
    'We could not confirm who owns or controls your business.',
  );
  await expect(page.getByTestId('confirm-decision-button')).toBeEnabled();
  await expectAccessible(page, 'decline reason');
  await maybeShot(page, '25a-decline-reason-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await composer.scrollIntoViewIfNeeded();
  await maybeShot(page, '25b-decline-reason-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByTestId('confirm-decision-button').click();
  const waiting = page.getByTestId('case-banner-second-approval');
  await expect(waiting).toContainText('Proposed: decline');
  await expect(waiting.getByTestId('case-decline-reason')).toContainText('Ownership or control unclear');
  await page.evaluate(() => window.scrollTo(0, 0));
  await maybeShot(page, '25c-case-decline-awaiting-second-desktop.png', { fullPage: false });
  await page.getByTestId('case-section-link-screening').click();
  const screening = page.getByTestId('case-section-screening');
  await expect(screening.locator('[data-testid^="possible-match-"]').first()).toBeVisible();
  await expect(screening).toContainText('open');
  await expect(screening.locator('[data-testid^="dismiss-match-"]')).toHaveCount(0);
  await maybeShot(page, '25c2-screening-frozen-awaiting-second-desktop.png', { fullPage: false });
}

/**
 * Once the sanctions match on a case is confirmed, a decline gives only the general reason, so
 * nobody tips the applicant off, and the proposal waits for a second reviewer with that reason.
 */
export async function declineAConfirmedMatch(page: Page, browser: Browser): Promise<void> {
  await openCaseInReview(page, browser);
  await page.getByTestId('case-section-link-screening').click();
  const confirm = page.locator('[data-testid^="confirm-match-"]').first();
  const matchId = (await confirm.getAttribute('data-testid'))?.replace('confirm-match-', '') ?? '';
  await confirm.click();
  await page
    .getByTestId(`match-reason-input-${matchId}`)
    .fill('Same name, birth year and nationality as the list entry.');
  await page.getByTestId(`match-resolve-submit-${matchId}`).click();
  await expect(page.getByTestId(`confirm-match-${matchId}`)).toBeHidden();

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId('decline-case-button').click();
  await expect(page.getByTestId('decline-reason-sanctions')).toContainText('not told about the match');
  await expect(radios(page)).toHaveCount(1);
  await expect(page.getByTestId('decline-reason-REQUIREMENTS_NOT_MET')).toBeChecked();
  await page
    .getByTestId('decision-reason-input')
    .fill('Confirmed match on a director against the sanctions list.');
  await expectAccessible(page, 'decline reason after a confirmed match');
  await maybeShot(page, '25d-decline-reason-sanctions-desktop.png', { fullPage: false });
  await page.getByTestId('confirm-decision-button').click();

  const waiting = page.getByTestId('case-banner-second-approval');
  await expect(waiting).toContainText('Proposed: decline');
  await expect(waiting.getByTestId('case-decline-reason')).toContainText('Does not meet our requirements');
  await maybeShot(page, '25e-decline-awaiting-second-desktop.png', { fullPage: false });
}
