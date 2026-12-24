import { expect, type Browser, type Page } from '@playwright/test';
import { mailCount, maybeShot, nextSignInCode } from './helpers.ts';
import { returnAsSecondReviewer } from './case-review.ts';
import { expectListsReadOnly } from './lists.ts';
import { expectProvidersReadOnly } from './providers.ts';
import { memberIsToldToAskAnAdmin } from './setup.ts';
import { expectPublishingForAdmins } from './publishing.ts';
import { setUpWithoutPassword } from './two-factor.ts';

/** Invites an address from the Team tab and returns the path of the link the console hands over. */
async function inviteFromTeamTab(page: Page, email: string, role: string): Promise<string> {
  await page.getByTestId('team-invite-email').fill(email);
  await page.getByTestId('team-invite-role').selectOption(role);
  await page.getByTestId('team-invite-submit').click();
  const sent = page.getByTestId('team-invite-sent');
  await expect(sent).toContainText(email);
  // No mail server in this run, so the console hands over the link to pass on.
  await expect(sent).toContainText('pass them this link');
  const path = new URL((await sent.locator('code').textContent()) ?? '').pathname;
  expect(path).toMatch(/^\/invite\/inv_/);
  return path;
}

/**
 * The owner, already past step-up on Settings, invites a senior reviewer. On a phone, she opens the
 * link, signs in with a code sent to the invited address, joins, and returns the decision that
 * was waiting for a second reviewer. The owner, signed in as someone else, is told the link is not
 * hers. A second invitation, withdrawn, stops working.
 */
export async function inviteTeammate(page: Page, browser: Browser, waitingCase: string): Promise<void> {
  await page.getByTestId('settings-tab-team').click();
  await expect(page.getByTestId('team-members')).toContainText('(you)');
  await expect(page.getByTestId('team-invite-form')).toContainText('It is just you so far');
  await maybeShot(page, '14-team-alone-desktop.png');

  await expect(page.getByTestId('team-invite-role')).toBeVisible();
  const ninaLink = await inviteFromTeamTab(page, 'nina.berg@example.com', 'senior_reviewer');
  await expect(page.getByTestId('team-invite-role-help')).toContainText('second approvals');
  await expect(page.getByTestId('team-invitations')).toContainText('Senior reviewer');
  await maybeShot(page, '14a-team-invited-desktop.png');

  // The owner, signed in as someone else, is told the link is not hers.
  await page.goto(ninaLink);
  await expect(page.getByTestId('invite-other-account')).toContainText('Sign in as nina.berg@example.com');
  await maybeShot(page, '14c-invite-other-account-desktop.png');

  // Signed out, the link says who invited whom, to what, and how to go on.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const nina = await phone.newPage();
  await nina.goto(ninaLink);
  await expect(nina.getByTestId('invite-page')).toContainText('Join Acme Pay');
  await expect(nina.getByTestId('invite-sign-in')).toContainText('nina.berg@example.com');
  await maybeShot(nina, '14b-invite-signed-out-mobile.png');
  await nina.getByTestId('invite-sign-in').click();
  await expect(nina).toHaveURL(/\/login\?next=%2Finvite%2F/);
  await expect(nina.getByRole('heading', { name: 'Sign in to accept your invitation' })).toBeVisible();

  // She proves the address with an emailed code, comes back to the invitation, and joins.
  await nina.getByTestId('tab-email-code').click();
  await nina.getByTestId('login-email-input').fill('nina.berg@example.com');
  // Told to wait on her first request, she still gets the code field, for a code sent earlier.
  await nina.route(
    '**/api/auth/email-otp/send-verification-otp',
    (route) =>
      route.fulfill({
        status: 429,
        json: {
          code: 'TOO_MANY_CODES',
          message: 'Too many codes were asked for this address in the last hour.',
        },
      }),
    { times: 1 },
  );
  await nina.getByTestId('login-otp-submit').click();
  await expect(nina.getByText('Too many codes were asked')).toBeVisible();
  await expect(nina.getByTestId('login-otp-input')).toBeVisible();
  const seen = mailCount();
  await nina.getByTestId('login-otp-resend').click();
  const code = await nextSignInCode(seen);
  // Asking again sends the same code, so the first email still works.
  const resent = mailCount();
  await nina.getByTestId('login-otp-resend').click();
  expect(await nextSignInCode(resent)).toBe(code);
  await nina.getByTestId('login-otp-input').fill(code);
  await nina.getByTestId('login-otp-submit').click();
  await expect(nina).toHaveURL(new RegExp(`${ninaLink}$`));
  // A code sign-up has no name yet, so joining asks for the one teammates will see.
  await expect(nina.getByTestId('invite-accept')).toBeDisabled();
  await nina.getByTestId('invite-name').fill('Nina Berg');
  await maybeShot(nina, '14e-invite-signed-in-mobile.png');
  await nina.getByTestId('invite-accept').click();
  await expect(nina).toHaveURL(/\/cases$/);
  await expect(nina.getByTestId('user-avatar-link')).toHaveText('NB');
  // With no password, her sign-in a moment ago is what confirms her for sensitive changes.
  await nina.goto('/settings');
  await expect(nina.getByTestId('step-up-password-input')).toHaveCount(0);
  await maybeShot(nina, '14g-step-up-without-password-mobile.png');
  // A sign-in too old to confirm her sends her to sign in again, without ending the one she has.
  await nina.route('**/api/security/confirm', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'sign_in_again', message: 'Sign in again to confirm it is you.' }),
    }),
  );
  await nina.getByTestId('step-up-confirm-button').click();
  await nina.getByTestId('step-up-sign-in-again').click();
  await expect(nina).toHaveURL(/\/login\?next=%2Fsettings$/);
  await nina.unroute('**/api/security/confirm');
  await nina.goto('/settings');
  await expect(nina.getByTestId('settings-page')).toBeVisible();
  // Before she confirms, the authenticator card says its changes wait for that.
  await expect(nina.getByTestId('two-factor-confirm-first')).toBeVisible();
  await maybeShot(nina, '14h-two-factor-off-mobile.png');
  await nina.getByTestId('step-up-confirm-button').click();
  await expect(nina.getByTestId('step-up-unlocked')).toBeVisible();
  await expect(nina.getByTestId('two-factor-confirm-first')).toHaveCount(0);
  // Without a password, she sets up an authenticator app on her confirmation instead.
  await setUpWithoutPassword(nina);
  await memberIsToldToAskAnAdmin(page, nina);
  await expectListsReadOnly(nina, 'EU Consolidated Sanctions (Fixture)');
  await expectProvidersReadOnly(nina);
  await expectPublishingForAdmins(nina);
  await returnAsSecondReviewer(nina, waitingCase);

  // The owner sees her in the team; a second invitation, withdrawn, stops working.
  await page.goto('/settings?tab=team');
  await expect(page.getByTestId('team-members')).toContainText('Nina Berg');
  await expect(page.getByTestId('team-members')).toContainText('Senior reviewer');
  const omarLink = await inviteFromTeamTab(page, 'omar.haddad@example.com', 'viewer');
  await maybeShot(page, '14f-team-with-member-desktop.png');
  await page.locator('[data-testid^="team-invitation-revoke-"]').click();
  await page.locator('[data-testid^="team-invitation-revoke-"][data-testid$="-confirm"]').click();
  await expect(page.getByTestId('team-invitations')).toBeHidden();
  const visitor = await phone.newPage();
  await visitor.goto(omarLink);
  await expect(visitor.getByTestId('invite-revoked')).toContainText('withdrawn');
  await maybeShot(visitor, '14d-invite-withdrawn-mobile.png');
  await phone.close();
}
