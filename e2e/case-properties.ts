import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';

/** What an integration sends with a case: its own IDs, a link back to its records, a date. */
export const integrationMetadata = (baseURL: string | undefined) => ({
  accountId: 'acct_e2e_1',
  accountUrl: new URL('/admin/accounts/acct_e2e_1', baseURL).toString(),
  plan: 'growth',
  signedUpOn: '2026-11-02',
  seats: 12,
  trial: false,
  notes:
    'Invented note from the support team: the applicant asked to verify on a phone, prefers email over calls, and opened the account after a referral from another invented customer.',
});

/** The reviewer sees what the business's system sent as properties: linked, typed and copyable. */
export async function seeTheProperties(page: Page, caseId: string): Promise<void> {
  // Only Chromium lets a test grant the clipboard; the others must still say what happened.
  const chromium = test.info().project.name === 'chromium';
  if (chromium) await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`/cases/${caseId}`);
  await page.getByTestId('case-section-properties').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('case-property-@reference')).toContainText('Your reference');
  await expect(page.getByTestId('case-property-value-@reference')).toHaveText('acct_e2e_1');
  const link = page.getByTestId('case-property-value-accountUrl');
  await expect(link).toHaveAttribute('href', /\/admin\/accounts\/acct_e2e_1$/);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.getByTestId('case-property-signedUpOn')).toHaveAttribute('data-kind', 'date');
  await expect(page.getByTestId('case-property-value-trial')).toHaveText('No');
  await expect(page.getByTestId('copy-property-trial')).toHaveCount(0);
  // A long value folds to three lines until the reviewer asks for all of it.
  const more = page.getByTestId('case-property-value-notes-more');
  await expect(more).toHaveText('Show all');
  await more.click();
  await expect(more).toHaveText('Show less');
  await expect(more).toHaveAttribute('aria-expanded', 'true');

  await page.getByTestId('case-property-accountId').hover();
  await page.getByTestId('copy-property-accountId').click();
  const status = page.getByTestId('case-properties-status');
  if (chromium) {
    await expect(status).toHaveText('Copied Account ID');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('acct_e2e_1');
  } else {
    // A browser that refuses the clipboard says so, rather than doing nothing.
    await expect(status).toHaveText(/^(Copied|Could not copy) Account ID$/);
  }
  // A copy the browser refuses says so, rather than doing nothing.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: () => Promise.reject(new Error('Refused for the test.')),
    });
  });
  await page.getByTestId('case-property-plan').hover();
  await page.getByTestId('copy-property-plan').click();
  await expect(status).toHaveText('Could not copy Plan');
  await expect(page.getByTestId('copy-property-plan')).toHaveAttribute('data-state', 'failed');
  await expectAccessible(page, 'case properties', '[data-testid="case-section-properties"]');
  await maybeShot(page, '20-case-properties-desktop.png', { fullPage: false });
  const { width, height } = page.viewportSize() ?? { width: 1440, height: 900 };
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('case-section-properties').scrollIntoViewIfNeeded();
  await expectAccessible(page, 'case properties (phone)', '[data-testid="case-section-properties"]');
  await maybeShot(page, '20a-case-properties-mobile.png', { fullPage: false });
  await page.setViewportSize({ width, height });

  // A case sent with nothing says what would show here, and how to send it.
  const bare = await page.request.post('/api/v1/cases', {
    data: { subjectType: 'person', person: { fullName: 'Invented Applicant', nationality: 'UTO' } },
  });
  expect(bare.status()).toBe(201);
  await page.goto(`/cases/${((await bare.json()) as { id: string }).id}`);
  const empty = page.getByTestId('case-properties-empty');
  await empty.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('case-properties-api-keys')).toHaveAttribute(
    'href',
    '/settings?tab=api_keys',
  );
  await maybeShot(page, '20b-case-properties-empty-desktop.png', { fullPage: false });
}
