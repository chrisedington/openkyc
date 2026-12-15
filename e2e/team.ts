import { expect, type Browser, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/**
 * The owner, already past step-up on Settings, invites a senior reviewer. The link says who is
 * invited to what before anyone signs in, tells someone signed in as another address to switch,
 * and stops working once the invitation is withdrawn.
 */
export async function inviteTeammate(page: Page, browser: Browser): Promise<void> {
  await page.getByTestId('settings-tab-team').click();
  await expect(page.getByTestId('team-members')).toContainText('(you)');
  await expect(page.getByTestId('team-invite-form')).toContainText('It is just you so far');
  await maybeShot(page, '14-team-alone-desktop.png');

  await page.getByTestId('team-invite-email').fill('nina.berg@example.com');
  await page.getByTestId('team-invite-role').selectOption('senior_reviewer');
  await expect(page.getByTestId('team-invite-role-help')).toContainText('second approvals');
  await page.getByTestId('team-invite-submit').click();
  const sent = page.getByTestId('team-invite-sent');
  await expect(sent).toContainText('nina.berg@example.com');
  // No mail server in this run, so the console hands over the link to pass on.
  await expect(sent).toContainText('pass them this link yourself');
  const link = (await sent.locator('code').textContent()) ?? '';
  const path = new URL(link).pathname;
  expect(path).toMatch(/^\/invite\/inv_/);
  await expect(page.getByTestId('team-invitations')).toContainText('Senior reviewer');
  await maybeShot(page, '14a-team-invited-desktop.png');

  // Signed out, the link says who invited whom, to what, and how to go on.
  const visitor = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const invited = await visitor.newPage();
  await invited.goto(path);
  await expect(invited.getByTestId('invite-page')).toContainText('Join Acme Pay');
  await expect(invited.getByTestId('invite-sign-in')).toContainText('nina.berg@example.com');
  await maybeShot(invited, '14b-invite-signed-out-mobile.png');
  await invited.getByTestId('invite-sign-in').click();
  await expect(invited).toHaveURL(/\/login\?next=%2Finvite%2F/);
  await expect(invited.getByRole('heading', { name: 'Sign in to accept your invitation' })).toBeVisible();

  // The owner, signed in as someone else, is told the link is not theirs.
  await page.goto(path);
  await expect(page.getByTestId('invite-other-account')).toContainText('Sign in as nina.berg@example.com');
  await maybeShot(page, '14c-invite-other-account-desktop.png');

  // Withdrawn, the link stops working.
  await page.goto('/settings?tab=team');
  const pending = page.locator('[data-testid^="team-invitation-revoke-"]');
  await pending.click();
  await expect(page.getByTestId('team-invitations')).toBeHidden();
  await invited.goto(path);
  await expect(invited.getByTestId('invite-revoked')).toContainText('withdrawn');
  await maybeShot(invited, '14d-invite-withdrawn-mobile.png');
  await visitor.close();
}
