import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** Didit's saved settings, as the server keeps them. */
async function savedChecks(page: Page): Promise<unknown> {
  const res = await page.request.get('/api/v1/providers');
  const body = (await res.json()) as {
    configured: Array<{ provider: string; settings: Record<string, unknown> }>;
  };
  return body.configured.find((p) => p.provider === 'didit')?.settings['services'];
}

/**
 * An admin finds the record checks for a country and turns one on and off again: each switch
 * saves at once, the count follows, and Didit itself stays off until it has a key. Leaves no check
 * on, so no investigation asks Didit.
 */
export async function expectRecordChecksToggle(page: Page) {
  await page.goto('/providers');
  const row = page.getByTestId('provider-didit');
  await row.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('provider-switch-didit')).toBeDisabled();
  await expect(page.getByTestId('record-checks-count-didit')).toHaveText('· 0 on');

  await page.getByTestId('record-checks-search-didit').fill('zzz');
  await expect(page.getByTestId('record-checks-none-didit')).toBeVisible();
  await page.getByTestId('record-checks-search-didit').fill('united kingdom');
  const check = page.getByTestId('record-check-switch-gbr_kingdom_residential');
  await expect(check).toBeVisible();
  await check.click();
  await expect(check).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('record-checks-count-didit')).toHaveText('· 1 on');
  expect(await savedChecks(page)).toEqual(['gbr_kingdom_residential']);
  await maybeShot(page, '02m-providers-record-checks-desktop.png', { fullPage: false });

  await check.click();
  await expect(check).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('record-checks-count-didit')).toHaveText('· 0 on');
  expect(await savedChecks(page)).toEqual([]);

  // The flow editor offers the records check to a person's flow, not to a business's.
  await page.goto('/flows');
  await page.getByTestId('select-workflow-kyc-standard').click();
  await expect(page.getByTestId('workflow-step-identity_records')).toContainText('Records check');
  await page.getByTestId('select-workflow-kyb-standard').click();
  await expect(page.getByTestId('workflow-step-identity_records')).toHaveCount(0);
  await page.goto('/cases');
}
