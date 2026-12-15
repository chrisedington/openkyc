import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * A console page left open follows the work. Told that an agent is working, it drops the pill once
 * the counts say the checks are done, without a reload. The answers say an agent is working until
 * the pill shows; every later one is the server's own, so the workspace must have no case being
 * checked when this runs. Altering only the first answer is not enough: the console may ask again
 * at once, as on a visibility change, and the pill would go before it is seen.
 */
export async function countsFollowTheWorkWithoutReload(page: Page): Promise<void> {
  let working = true;
  await page.route('**/api/v1/queues', async (route) => {
    const response = await route.fetch();
    if (!working) return route.fulfill({ response });
    const counts = (await response.json()) as Record<string, number>;
    return route.fulfill({ response, json: { ...counts, investigating: 1 } });
  });
  try {
    await page.goto('/cases');
    const pill = page.getByTestId('agents-working-pill');
    await expect(pill).toHaveText(/1 agent working/);
    await maybeShot(page, '28-counts-agent-working-desktop.png', { fullPage: false });
    working = false;
    await expect(pill).toHaveCount(0, { timeout: 8_000 });
    await maybeShot(page, '28b-counts-caught-up-desktop.png', { fullPage: false });
  } finally {
    await page.unroute('**/api/v1/queues');
  }
}
