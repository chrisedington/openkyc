import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * An admin lets the business decline through the API, keeps closed cases' data for seven years, and
 * publishes the policy. The page keeps the choices, and a case opened afterwards is held to the
 * version just published.
 */
export async function allowApiDeclines(page: Page): Promise<void> {
  await page.goto('/policies');
  await expect(page.getByTestId('policies-page')).toBeVisible();
  const declines = page.getByTestId('policy-api-decisions');
  const approvals = page.getByTestId('policy-api-approvals');
  await expect(declines).not.toBeChecked();
  // Approving through the API is a second choice, open only once declines are allowed.
  await expect(approvals).toBeDisabled();
  await declines.check();
  await expect(approvals).toBeEnabled();
  await expect(approvals).not.toBeChecked();
  await page.getByTestId('policy-retention-closed').fill('2555');
  await page.getByTestId('publish-policy-button').click();
  const published = page.getByText(/Published kyc-standard v(\d+)\. New cases use it/);
  await expect(published).toBeVisible();
  const version = /v(\d+)/.exec((await published.textContent()) ?? '')?.[1];
  await maybeShot(page, '16-policy-api-decisions-desktop.png');

  await page.reload();
  await expect(page.getByTestId('policy-api-decisions')).toBeChecked();
  await expect(page.getByTestId('policy-api-approvals')).not.toBeChecked();
  await expect(page.getByTestId('policy-retention-closed')).toHaveValue('2555');
  // The list holds each policy once, at its newest version.
  await expect(page.getByTestId('select-policy-kyc-standard')).toHaveCount(1);
  await expect(page.getByTestId('select-policy-kyc-standard')).toContainText(`v${version}`);

  const opened = await page.request.post('/api/v1/cases', {
    data: {
      subjectType: 'person',
      person: { fullName: 'Invented Applicant After Publishing', nationality: 'UTO' },
    },
  });
  expect(opened.status()).toBe(201);
  const { id } = (await opened.json()) as { id: string };
  await page.goto(`/cases/${id}`);
  await expect(page.getByTestId('case-policy-version')).toHaveText(`kyc-standard v${version}`);
  await maybeShot(page, '16b-case-after-publishing-desktop.png', { fullPage: false });
}
