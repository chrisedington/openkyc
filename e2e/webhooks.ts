import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * The owner, past step-up on Settings, adds a webhook endpoint and sends it a test event. Nobody
 * answers at the address, so the test fails, and the delivery log shows what was sent and why it
 * did not arrive. A private address is refused before it is saved.
 */
export async function checkWebhooks(page: Page): Promise<void> {
  await page.getByTestId('settings-tab-webhooks').click();
  await expect(page.getByTestId('webhooks-empty')).toBeVisible();
  await expect(page.getByTestId('deliveries-empty')).toBeVisible();
  await maybeShot(page, '13d-webhooks-empty-desktop.png');

  await page.getByTestId('new-webhook-url').fill('http://169.254.169.254/latest/meta-data');
  await page.getByTestId('create-webhook-button').click();
  await expect(page.getByTestId('webhook-error')).toContainText(/Blocked|private|loopback/i);

  await page.getByTestId('new-webhook-url').fill('https://hooks.example.invalid/openkyc');
  await page.getByTestId('create-webhook-button').click();
  await expect(page.getByTestId('created-webhook-secret')).toContainText('whsec_');
  const endpoint = page.locator('[data-testid^="webhook-row-"]');
  await expect(endpoint).toContainText('Nothing sent yet');

  await endpoint.getByRole('button', { name: 'Send test event' }).click();
  const result = page.locator('[data-testid^="webhook-test-result-"]');
  // The row stops polling after 20 seconds; the log's own refresh still brings a slow answer in.
  await expect(result).toContainText('Test failed', { timeout: 40_000 });

  const delivery = page.locator('[data-testid^="delivery-row-"]').first();
  await expect(delivery).toContainText('webhook.test');
  await expect(delivery.locator('[data-testid^="delivery-state-"]')).toHaveText('Failed');
  await delivery.getByRole('button', { expanded: false }).click();
  const detail = page.locator('[data-testid^="delivery-detail-"]');
  await expect(detail).toContainText('Attempt 1');
  await expect(detail).toContainText('"event": "webhook.test"');
  await expect(detail.locator('[data-testid^="delivery-resend-"]')).toBeVisible();
  await maybeShot(page, '13e-webhooks-test-failed-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '13f-webhooks-test-failed-mobile.png');
  await page.setViewportSize({ width: 1440, height: 900 });
}
