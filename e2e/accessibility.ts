import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

const WCAG_A_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Fails with every WCAG 2.2 A or AA rule the page breaks, and the elements that break it. */
export async function expectAccessible(page: Page, screen: string): Promise<void> {
  // Contrast is measured on what is painted, so let entrance animations finish first.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_A_AA).analyze();
  const found = violations.map(
    (v) =>
      `${v.id} (${v.impact ?? 'unrated'}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`,
  );
  expect(found, `the ${screen} screen breaks WCAG A or AA`).toEqual([]);
}

/** The applicant's new screen has put focus on its heading, so a screen reader announces it. */
export async function expectScreenAnnounced(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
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
