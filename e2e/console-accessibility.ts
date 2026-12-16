import { expect, type Page } from '@playwright/test';
import { violationsOn } from './accessibility.ts';

const PAGES = [
  '/cases',
  '/cases?queue=high_risk',
  '/people',
  '/businesses',
  '/screening',
  '/screening?view=resolved',
  '/policies',
  '/flows',
  '/agents',
  '/providers',
  '/lists',
  '/audit',
  '/retention',
  '/settings',
];

const WIDTHS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];

/**
 * Time for the whole scan: a sign-in, then up to five seconds for each page, the two cases
 * included, at each width. It grows with the pages, so adding one cannot push the scan past a
 * fixed limit; a page that hangs still fails on its own wait.
 */
export const SCAN_TIMEOUT_MS = 15_000 + (PAGES.length + 2) * WIDTHS.length * 5_000;

const scan = async (page: Page, path: string) => {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  return violationsOn(page);
};

/**
 * Every page of the console, with the cases the earlier tests left, passes the WCAG 2.2 A and AA
 * scan at desktop and phone widths: the queues, a business case and a person case, and every
 * configuration page.
 */
export async function everyConsolePageIsAccessible(page: Page): Promise<void> {
  const listed = (await (await page.request.get('/api/v1/cases?limit=200')).json()) as {
    cases: Array<{ id: string; subjectType: 'person' | 'business' }>;
  };
  const business = listed.cases.find((c) => c.subjectType === 'business');
  const person = listed.cases.find((c) => c.subjectType === 'person');
  const cases = [business, person].flatMap((c) => (c ? [`/cases/${c.id}`] : []));
  expect(cases).toHaveLength(2);

  // Every page is scanned before failing, so one run lists all there is to fix.
  const failing: Record<string, string[]> = {};
  for (const size of WIDTHS) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const path of [...PAGES, ...cases]) {
      const found = await scan(page, path);
      if (found.length > 0) failing[`${path} (${size.name})`] = found;
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(failing, 'console pages that break WCAG A or AA').toEqual({});
}
