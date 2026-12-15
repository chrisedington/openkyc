import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * A console page left open follows the work. Told at first that an agent is working, it drops the
 * pill once the counts say the checks are done, without a reload. Only the first answer is altered
 * to say an agent is working; every later one is the server's own, so the workspace must have no
 * case being checked when this runs.
 */
export async function countsFollowTheWorkWithoutReload(page: Page): Promise<void> {
  let first = true;
  await page.route('**/api/v1/queues', async (route) => {
    const response = await route.fetch();
    if (!first) return route.fulfill({ response });
    first = false;
    const counts = (await response.json()) as Record<string, number>;
    return route.fulfill({ response, json: { ...counts, investigating: 1 } });
  });
  try {
    await page.goto('/cases');
    const pill = page.getByTestId('agents-working-pill');
    await expect(pill).toHaveText(/1 agent working/);
    await maybeShot(page, '28-counts-agent-working-desktop.png', { fullPage: false });
    await expect(pill).toHaveCount(0, { timeout: 8_000 });
    await maybeShot(page, '28b-counts-caught-up-desktop.png', { fullPage: false });
  } finally {
    await page.unroute('**/api/v1/queues');
  }
}
