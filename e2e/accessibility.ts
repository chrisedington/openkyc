import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const WCAG_A_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Every WCAG 2.2 A or AA rule the page breaks, with the elements that break it. `within` scans only
 * the part of the page a CSS selector names.
 */
export async function violationsOn(page: Page, within?: string): Promise<string[]> {
  // Contrast is measured on what is painted, so let entrance animations finish first. Ones that
  // loop for as long as the screen waits (a pulse, a spinner) never finish, and are not waited on.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );
  const axe = new AxeBuilder({ page }).withTags(WCAG_A_AA);
  const { violations } = await (within ? axe.include(within) : axe).analyze();
  return violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'unrated'}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`,
  );
}

/** Fails with every WCAG 2.2 A or AA rule the page, or the part `within` names, breaks. */
export async function expectAccessible(page: Page, screen: string, within?: string): Promise<void> {
  expect(await violationsOn(page, within), `the ${screen} screen breaks WCAG A or AA`).toEqual([]);
}

/**
 * The applicant's new screen has put focus on its heading, so a screen reader announces it. The
 * wait is long enough for the last step, whose answer waits on the case being opened for review.
 */
export async function expectScreenAnnounced(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused({ timeout: 20_000 });
}

/** A screen the applicant reaches without a step change, such as on opening a link: there, then scanned. */
export async function expectAccessibleScreen(page: Page, testId: string, screen: string): Promise<void> {
  await expect(page.getByTestId(testId)).toBeVisible();
  await expectAccessible(page, screen);
}

/** Saying no to the notice sends nothing, says so, and the screen that says it passes the scan. */
export async function declineNotice(page: Page): Promise<void> {
  await page.getByTestId('consent-decline').click();
  await expect(page.getByTestId('consent-declined')).toContainText('Nothing has been sent');
  await expectScreenAnnounced(page);
  await expectAccessible(page, 'notice declined');
}

/**
 * Moves the applicant on with the main button, as they would, and checks the screen it lands on
 * announces itself and passes the WCAG scan.
 */
export async function nextStep(page: Page, screen: string): Promise<void> {
  await page.getByTestId('applicant-next-button').click();
  await expectScreenAnnounced(page);
  await expectAccessible(page, screen);
}
