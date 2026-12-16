import { expect, type Page, type Request } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** A case action, in the header at the top of the page or in the bar that replaces it further down. */
const visibleAction = (page: Page, testId: string) =>
  page.locator(`[data-testid="${testId}"], [data-testid="${testId}-dock"]`).filter({ visible: true }).first();

const queueRow = (page: Page) =>
  page.locator('[data-testid^="case-row-"]', { hasText: 'Anna Maria Eriksson' });

/**
 * A reviewer works the specimen passport case the applicant test just finished: finds it in the
 * queue by why it waits, reads the photos against the application and checks the audit chain. The
 * applicant declared a public role, so approving waits for a second reviewer, and the workspace has
 * none yet. Returns the case's address.
 */
export async function reviewPersonCase(page: Page): Promise<string> {
  // The queue says why the case waits, and catches up by itself once the checks finish.
  await page.goto('/cases');
  const row = queueRow(page);
  const reasons = row.locator('[data-testid^="queue-reasons-"]');
  await expect(reasons).toContainText('Specimen document', { timeout: 30_000 });
  await expect(reasons).not.toContainText('Checking');
  await maybeShot(page, '09b-queue-reasons-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row.getByText('Specimen document').filter({ visible: true })).toHaveCount(1);
  await maybeShot(page, '09c-queue-reasons-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('j');
  await expect(row.locator('[data-queue-row]')).toBeFocused();
  await reasons.click();
  await expect(page.getByTestId('case-detail-page')).toBeVisible();

  // The reviewer sees the applicant's photos beside what was read from them.
  await page.getByTestId('case-section-link-identity').click();
  await expect(page.getByTestId('document-comparison')).toContainText('ERIKSSON', { timeout: 30_000 });
  const documentPhoto = page.locator('[data-testid="identity-document"] img').first();
  await expect
    .poll(() => documentPhoto.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  await expect(page.getByTestId('identity-face')).toBeVisible();
  await expect(page.locator('[data-testid="identity-face"] img')).toHaveCount(3);
  await maybeShot(page, '10g-person-case-identity-desktop.png', { fullPage: false });
  // Everything read from the passport shows, not only the fields the application gave.
  await expect(page.getByTestId('document-facts')).toContainText('1974-08-12');
  await expect(page.getByTestId('application-details')).toContainText('anna.eriksson@example.com');

  // Each photo load is its own audit entry; the chain still verifies and the list folds them.
  await page.getByTestId('verify-case-chain-button').click();
  await expect(page.getByTestId('chain-verification-result')).toContainText('match their hashes');
  await page.reload();
  await expect(page.getByTestId('activity-list')).toContainText(/Viewed \d+ files/);
  // The applicant's agreement to the notice is on the same chain.
  await expect(page.getByTestId('activity-list')).toContainText('Applicant agreed to the notice');
  await page.getByTestId('activity-list').scrollIntoViewIfNeeded();
  await maybeShot(page, '10g-case-activity-consent.png', { fullPage: false });

  // The declared public role needs a second reviewer. Alone in the workspace, the reviewer is told
  // before deciding that nobody could confirm it yet.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId('approve-case-button').click();
  await expect(page.getByTestId('second-reviewer-note')).toContainText('self-declared PEP status');
  await expect(page.getByTestId('second-reviewer-nobody')).toBeVisible();
  await maybeShot(page, '10g2-second-reviewer-desktop.png', { fullPage: false });
  await page.getByTestId('decision-reason-input').fill('Documents and answers are consistent.');
  await page.getByTestId('confirm-decision-button').click();
  const waiting = page.getByTestId('case-banner-second-approval');
  await expect(waiting).toContainText('You proposed this');
  await expect(waiting.getByTestId('case-second-approval-reasons')).toContainText('self-declared PEP status');
  await expect(waiting.getByTestId('second-reviewer-nobody')).toBeVisible();
  await maybeShot(page, '10g3-second-approval-waiting-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '10g4-second-approval-waiting-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await anEvidenceOpenIsNotRepeated(page);
  return page.url();
}

/**
 * Opening a source is recorded in the audit log under whoever opens it, so an open refused because
 * the browser moved to another workspace is not sent again once the reviewer chooses: they open it
 * again themselves, as whoever the browser is then signed in as.
 */
async function anEvidenceOpenIsNotRepeated(page: Page): Promise<void> {
  const item = page.getByTestId('evidence-item-1');
  await item.scrollIntoViewIfNeeded();
  await expect(item).toHaveAttribute('aria-expanded', 'false');
  const evidenceOpen = /\/api\/v1\/cases\/[^/]+\/evidence\/[^/]+$/;
  let opens = 0;
  const count = (request: Request) => {
    if (request.method() === 'GET' && evidenceOpen.test(request.url())) opens += 1;
  };
  page.on('request', count);
  await page.route(
    evidenceOpen,
    (route) =>
      route.fulfill({
        status: 409,
        json: {
          error: 'workspace_changed',
          message: 'This browser moved to another workspace in another tab.',
        },
      }),
    { times: 1 },
  );
  await item.click();
  await expect(page.getByTestId('workspace-changed')).toBeVisible();
  await page.getByTestId('workspace-changed-continue').click();
  await expect(page.getByTestId('workspace-changed')).toBeHidden();
  const openAgain = page.getByTestId('evidence-open-again-1');
  await expect(openAgain).toBeVisible();
  expect(opens).toBe(1);
  await maybeShot(page, '10g5a-evidence-open-again-desktop.png', { fullPage: false });
  await openAgain.click();
  await expect(openAgain).toBeHidden();
  await expect(page.getByTestId('evidence-detail-1')).not.toContainText('another workspace');
  expect(opens).toBe(2);
  page.off('request', count);
  await item.click();
}

/** A senior reviewer, on a phone, sees why the decision waits for them and returns it with a reason. */
export async function returnAsSecondReviewer(page: Page, caseUrl: string): Promise<void> {
  await page.goto(caseUrl);
  await expect(page.getByTestId('case-second-approval-reasons')).toContainText('self-declared PEP status');
  await expect(page.getByTestId('second-reviewer-nobody')).toHaveCount(0);
  await visibleAction(page, 'second-approval-disagree').click();
  await page.getByTestId('decision-reason-input').fill('Please ask for proof of address first.');
  await maybeShot(page, '10g5-second-reviewer-return-mobile.png', { fullPage: false });
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-second-approval')).toBeHidden();
}

/**
 * Back with the case the second reviewer returned: at phone width the reviewer sees the second
 * reviewer is there now, asks the applicant for more, and finally withdraws the case.
 */
export async function askAgainAndWithdraw(page: Page, caseUrl: string): Promise<void> {
  await page.goto(caseUrl);
  const row = queueRow(page);
  // At phone width the actions follow the reader in a bar at the bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await visibleAction(page, 'approve-case-button').click();
  await expect(page.getByTestId('second-reviewer-note')).toContainText('self-declared PEP status');
  await expect(page.getByTestId('second-reviewer-nobody')).toHaveCount(0);
  await maybeShot(page, '10g6-second-reviewer-note-mobile.png', { fullPage: false });
  await page.getByTestId('decision-reason-input').press('Escape');
  await page.evaluate(() => window.scrollTo(0, 0));
  await maybeShot(page, '10h-person-case-top-mobile.png', { fullPage: false });
  await page.getByTestId('case-section-identity').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('approve-case-button-dock')).toBeVisible();
  await maybeShot(page, '10i-person-identity-mobile.png', { fullPage: false });

  // Asking for more: the reviewer picks the steps to redo and writes to the applicant.
  await page.getByTestId('request-info-button-dock').click();
  await expect(page.getByTestId('decision-composer')).toHaveAttribute('data-mode', 'request_info');
  await page.locator('label', { has: page.getByTestId('rfi-step-proof_of_address') }).click();
  await expect(page.getByTestId('rfi-step-proof_of_address')).toBeChecked();
  await page
    .getByTestId('decision-reason-input')
    .fill('Please send a clearer photo of your passport and a recent utility bill.');
  await maybeShot(page, '10j-request-info-mobile.png', { fullPage: false });
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-waiting')).toContainText('identity document, proof of address');
  await expect(page.getByTestId('case-notice')).toContainText('Request sent');

  // Withdrawing closes the case with a reason; nothing is erased.
  await page.getByTestId('withdraw-case-button').click();
  await page.getByTestId('decision-reason-input').fill('Applicant asked us to stop.');
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-final')).toContainText('Withdrawn');
  await expect(page.getByTestId('case-banner-final')).toContainText('Applicant asked us to stop.');
  await expect(page.getByTestId('withdraw-case-button')).toBeHidden();
  // With nothing else waiting, the banner says so instead of offering a next case.
  await expect(page.getByTestId('queue-clear')).toBeVisible();
  await page.getByTestId('case-banner-final').scrollIntoViewIfNeeded();
  await maybeShot(page, '10k-case-withdrawn-mobile.png', { fullPage: false });
  await page.getByTestId('back-to-queue').click();
  // On a phone the status sits under the name; its column is hidden.
  await expect(row.getByText('Withdrawn').filter({ visible: true })).toHaveCount(1);
  await maybeShot(page, '10l-queue-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** A senior reviewer, on a phone, sees why the decision waits for them and returns it with a reason. */
export async function returnAsSecondReviewer(page: Page, caseUrl: string): Promise<void> {
  await page.goto(caseUrl);
  await expect(page.getByTestId('case-second-approval-reasons')).toContainText('self-declared PEP status');
  await expect(page.getByTestId('second-reviewer-nobody')).toHaveCount(0);
  await visibleAction(page, 'second-approval-disagree').click();
  await page.getByTestId('decision-reason-input').fill('Please ask for proof of address first.');
  await maybeShot(page, '10g5-second-reviewer-return-mobile.png', { fullPage: false });
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-second-approval')).toBeHidden();
}

/**
 * Back with the case the second reviewer returned: at phone width the reviewer sees the second
 * reviewer is there now, asks the applicant for more, and finally withdraws the case.
 */
export async function askAgainAndWithdraw(page: Page, caseUrl: string): Promise<void> {
  await page.goto(caseUrl);
  const row = queueRow(page);
  // At phone width the actions follow the reader in a bar at the bottom.
  await page.setViewportSize({ width: 390, height: 844 });
  await visibleAction(page, 'approve-case-button').click();
  await expect(page.getByTestId('second-reviewer-note')).toContainText('self-declared PEP status');
  await expect(page.getByTestId('second-reviewer-nobody')).toHaveCount(0);
  await maybeShot(page, '10g6-second-reviewer-note-mobile.png', { fullPage: false });
  await page.getByTestId('decision-reason-input').press('Escape');
  await page.evaluate(() => window.scrollTo(0, 0));
  await maybeShot(page, '10h-person-case-top-mobile.png', { fullPage: false });
  await page.getByTestId('case-section-identity').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('approve-case-button-dock')).toBeVisible();
  await maybeShot(page, '10i-person-identity-mobile.png', { fullPage: false });

  // Asking for more: the reviewer picks the steps to redo and writes to the applicant.
  await page.getByTestId('request-info-button-dock').click();
  await expect(page.getByTestId('decision-composer')).toHaveAttribute('data-mode', 'request_info');
  await page.locator('label', { has: page.getByTestId('rfi-step-proof_of_address') }).click();
  await expect(page.getByTestId('rfi-step-proof_of_address')).toBeChecked();
  await page
    .getByTestId('decision-reason-input')
    .fill('Please send a clearer photo of your passport and a recent utility bill.');
  await maybeShot(page, '10j-request-info-mobile.png', { fullPage: false });
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-waiting')).toContainText('identity document, proof of address');
  await expect(page.getByTestId('case-notice')).toContainText('Request sent');

  // Withdrawing closes the case with a reason; nothing is erased.
  await page.getByTestId('withdraw-case-button').click();
  await page.getByTestId('decision-reason-input').fill('Applicant asked us to stop.');
  await page.getByTestId('confirm-decision-button').click();
  await expect(page.getByTestId('case-banner-final')).toContainText('Withdrawn');
  await expect(page.getByTestId('case-banner-final')).toContainText('Applicant asked us to stop.');
  await expect(page.getByTestId('withdraw-case-button')).toBeHidden();
  // With nothing else waiting, the banner says so instead of offering a next case.
  await expect(page.getByTestId('queue-clear')).toBeVisible();
  await page.getByTestId('case-banner-final').scrollIntoViewIfNeeded();
  await maybeShot(page, '10k-case-withdrawn-mobile.png', { fullPage: false });
  await page.getByTestId('back-to-queue').click();
  // On a phone the status sits under the name; its column is hidden.
  await expect(row.getByText('Withdrawn').filter({ visible: true })).toHaveCount(1);
  await maybeShot(page, '10l-queue-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/**
 * A refresh still out for one case is dropped once the page moves to another, so the page never shows
 * one case at another's address, where a note would be saved to the case in the address.
 */
export async function aRefreshForAnotherCaseIsDropped(page: Page): Promise<void> {
  const list = await page.request.get('/api/v1/cases?limit=2');
  const { cases } = (await list.json()) as { cases: { id: string; referenceCode: string }[] };
  const [here, there] = cases;
  if (!here || !there) throw new Error('Two cases are needed.');
  const casePage = page.getByTestId('case-detail-page');
  // The other case first, then this one through the queue, so going back two steps returns to the
  // other case on the same page.
  await page.goto(`/cases/${there.id}`);
  await expect(casePage).toContainText(there.referenceCode);
  await page.getByTestId('nav-cases').click();
  await page.getByTestId(`case-row-${here.referenceCode}`).click();
  await expect(casePage).toContainText(here.referenceCode);

  // Saving a note refreshes the case; that refresh is held until the page has moved on.
  const refresh = (request: Request) =>
    request.method() === 'GET' && request.url().endsWith(`/api/v1/cases/${here.id}`);
  const outcome = new Promise<'answered' | 'cancelled'>((resolve) => {
    page.on('requestfinished', (request) => refresh(request) && resolve('answered'));
    page.on('requestfailed', (request) => refresh(request) && resolve('cancelled'));
  });
  let arrived = () => {};
  const reached = new Promise<void>((resolve) => (arrived = resolve));
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    `**/api/v1/cases/${here.id}`,
    async (route) => {
      arrived();
      await held;
      await route.continue().catch(() => undefined);
    },
    { times: 1 },
  );
  await page.getByTestId('case-note-input').fill('Invented note: checked the address against the file.');
  await page.getByTestId('add-note-button').click();
  await reached;
  await page.evaluate(() => history.go(-2));
  await expect(page).toHaveURL(new RegExp(`/cases/${there.id}$`));
  await expect(casePage).toContainText(there.referenceCode);
  release();
  // The refresh for the case left behind was cancelled, not answered into the case on screen.
  expect(await outcome).toBe('cancelled');
  await page.unroute(`**/api/v1/cases/${here.id}`);
  await expect(casePage).toContainText(there.referenceCode);
  await expect(casePage).not.toContainText(here.referenceCode);
}
