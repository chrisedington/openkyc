import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { mailCount, maybeShot, nextSignInCode } from './helpers.ts';
import { E2E_CLOUD_PORT, E2E_SETUP_TOKEN } from './settings.ts';
import { cloudWorkspaceSetsUpScreening } from './setup.ts';
import { staleTabIsStopped, switchWorkspace } from './stale-tab.ts';
import { turnOnTwoFactor } from './two-factor.ts';

// Cloud mode: a person signs up with an emailed code, names a workspace and lands in it. Each
// workspace is theirs alone; another person who signs up sees only their own.

test.skip(
  Boolean(process.env['E2E_BASE_URL']),
  'The image and compose runs start a self-hosted server only.',
);
test.use({ baseURL: `http://127.0.0.1:${E2E_CLOUD_PORT}` });

/** Types the address, waits for the emailed code and enters it, as the person would from their inbox. */
async function proveAddress(page: Page, email: string): Promise<void> {
  await page.getByTestId('login-email-input').fill(email);
  const seen = mailCount();
  await page.getByTestId('login-otp-submit').click();
  await page.getByTestId('login-otp-input').fill(await nextSignInCode(seen));
  await page.getByTestId('login-otp-submit').click();
}

async function nameWorkspace(page: Page, workspace: string, yourName?: string): Promise<void> {
  if (yourName) await page.getByTestId('new-workspace-your-name').fill(yourName);
  await page.getByTestId('new-workspace-name').fill(workspace);
  await page.getByTestId('new-workspace-terms').check();
  await page.getByTestId('new-workspace-submit').click();
  await expect(page).toHaveURL(/\/cases/);
  await expect(page.getByTestId('workspace-switcher')).toContainText(workspace);
}

test.describe.serial('Cloud sign-up', () => {
  test('a new person signs up with an emailed code, names a workspace and starts another', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByTestId('sign-up-link').click();
    await expect(page.getByRole('heading', { name: 'Create your OpenKYC account' })).toBeVisible();
    // Signing up is by emailed code only: no password to choose, no passkey yet.
    await expect(page.getByTestId('tab-password')).toHaveCount(0);
    await expect(page.getByTestId('passkey-signin-button')).toHaveCount(0);
    await expectAccessible(page, 'sign-up');
    await maybeShot(page, 'cloud-sign-up.png', { fullPage: false });

    await proveAddress(page, 'ines.duarte@example.com');
    await expect(page).toHaveURL(/\/new-workspace/);
    await expect(page.getByRole('heading', { name: 'Name your workspace' })).toBeVisible();
    await expect(page.getByTestId('new-workspace')).toContainText('ines.duarte@example.com');
    await expect(page.getByRole('link', { name: 'terms of service' })).toBeVisible();
    await expectAccessible(page, 'new workspace');
    await maybeShot(page, 'cloud-new-workspace.png', { fullPage: false });

    await nameWorkspace(page, 'Duarte Payments', 'Inês Duarte');
    await maybeShot(page, 'cloud-first-cases.png', { fullPage: false });
    await cloudWorkspaceSetsUpScreening(page);

    // She has no password: a sensitive change points her to confirming with the sign-in she just made.
    await page.goto('/settings?tab=workspace');
    await page.getByTestId('workspace-privacy-url').fill('https://duarte-payments.example/privacy');
    await page.getByTestId('workspace-save').click();
    await expect(page.getByTestId('step-up-confirm-button')).toBeFocused();
    await page.getByTestId('step-up-confirm-button').click();
    await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
    await page.getByTestId('workspace-save').click();
    await expect(page.getByTestId('workspace-saved')).toBeVisible();
    // When the five minutes run out, a refused save brings the confirmation back and puts her on it.
    await page.route('**/api/v1/workspace', (route) =>
      route.request().method() === 'PATCH'
        ? route.fulfill({
            status: 403,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'step_up_required', message: 'Confirm it is you to continue.' }),
          })
        : route.continue(),
    );
    await page.getByTestId('workspace-privacy-url').fill('https://duarte-payments.example/privacy-policy');
    await page.getByTestId('workspace-save').click();
    await expect(page.getByTestId('step-up-unlocked')).toBeHidden();
    await expect(page.getByTestId('step-up-confirm-button')).toBeFocused();
    await page.unroute('**/api/v1/workspace');

    // Another starts from the switcher, opens in its place, and both stay on the switcher.
    await page.getByTestId('workspace-switcher').click();
    await page.getByTestId('new-workspace-link').click();
    await expect(page.getByRole('heading', { name: 'Create another workspace' })).toBeVisible();
    await expect(page.getByTestId('new-workspace-your-name')).toHaveCount(0);
    await nameWorkspace(page, 'Duarte Labs');

    // Switching leaves the page: an edit not yet published asks first, as a link does, and the other
    // workspace then opens afresh, with nothing from this one on screen.
    await page.goto('/flows');
    const name = page.getByTestId('workflow-name-input');
    await page.getByTestId('select-workflow-kyc-standard').click();
    await name.fill('Duarte Labs KYC');
    await switchWorkspace(page, 'Duarte Payments');
    await page.getByTestId('leave-guard-stay').click();
    await expect(page.getByTestId('workspace-switcher')).toContainText('Duarte Labs');
    await expect(name).toHaveValue('Duarte Labs KYC');
    // Back while the switch is under way waits for it, so the console never names one workspace
    // while the session is in the other.
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    await page.route('**/api/security/switch-workspace', async (route) => {
      await held;
      await route.continue();
    });
    await page.clock.install();
    // Time stands still until the test moves it, so a slow browser cannot pass the eight seconds
    // after which the page offers a way on, before the test has looked for the held message.
    await page.clock.pauseAt(Date.now() + 1_000);
    await switchWorkspace(page, 'Duarte Payments');
    // Back the moment the page appears, before anything else can run: the guard must already hold.
    await page.evaluate(() => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector('[data-testid="switch-workspace"]')) return;
        observer.disconnect();
        history.back();
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByTestId('leave-guard-leave').click();
    await expect(page.getByTestId('switch-workspace-held')).toBeVisible();
    // A switch that does not settle offers a way on rather than holding the person there.
    await page.clock.fastForward(8_000);
    await page.clock.resume();
    await expect(page.getByTestId('switch-workspace-open-console')).toBeVisible();
    // Taking it, the console opens in the workspace the session is still in. When the switch lands
    // later, the console's next request is refused, and the notice offers the workspace now in use.
    await page.getByTestId('switch-workspace-open-console').click();
    await expect(page).toHaveURL(/\/cases$/);
    await expect(page.getByTestId('workspace-switcher')).toContainText('Duarte Labs');
    const switched = page.waitForResponse('**/api/security/switch-workspace');
    release();
    await switched;
    await page.unroute('**/api/security/switch-workspace');
    // Whichever request comes next is refused: the console's own first load if it was still out,
    // or else its refresh on coming back into view, which waits if the notice is already open.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByTestId('workspace-changed')).toContainText('Duarte Labs');
    await page.getByTestId('workspace-changed-open-other').click();
    await expect(page.getByTestId('workspace-changed')).toBeHidden();
    await expect(page.getByTestId('workspace-switcher')).toContainText('Duarte Payments');
    await page.getByTestId('nav-flows').click();
    await page.getByTestId('select-workflow-kyc-standard').click();
    await expect(name).not.toHaveValue('Duarte Labs KYC');

    await staleTabIsStopped(page, 'Duarte Payments', 'Duarte Labs');
  });

  test('someone who signs in with no workspace is offered one, and sees only their own', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/login');
    await proveAddress(page, 'kofi.mensah@example.com');

    await expect(page.getByTestId('no-workspace')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();
    await expectAccessible(page, 'no workspace');
    await page.getByTestId('no-workspace-create').click();

    await nameWorkspace(page, 'Mensah Remit', 'Kofi Mensah');
    await page.getByTestId('workspace-switcher').click();
    const menu = page.getByTestId('workspace-menu');
    await expect(menu).toContainText('Mensah Remit');
    await expect(menu).not.toContainText('Duarte');
    await page.keyboard.press('Escape');

    // After a change in Settings, the page reads who is signed in. Refused because the browser has
    // changed hands, that read leaves the page to the notice, not to the sign-in page.
    await page.goto('/settings');
    // Loaded first, so the refusal below is for the read after the change, not for the page's own.
    await expect(page.getByTestId('step-up-confirm-button')).toBeEnabled();
    await page.route(
      '**/api/security/me',
      (route) =>
        route.fulfill({
          status: 409,
          json: { error: 'account_changed', message: 'Someone else signed in to this browser.' },
        }),
      { times: 1 },
    );
    await page.getByTestId('step-up-confirm-button').click();
    await expect(page.getByTestId('account-changed')).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
    // Opened again, the console is whoever is signed in now: here, still Kofi.
    await page.getByTestId('account-changed-reload').click();
    await expect(page).toHaveURL(/\/cases$/);
    await expect(page.getByTestId('account-changed')).toBeHidden();
    await expect(page.getByTestId('workspace-switcher')).toContainText('Mensah Remit');

    // In another tab of the same browser, someone else signs in. Nothing on Kofi's page is theirs:
    // its next request is refused, and the page can only open again for whoever is signed in now.
    const other = await context.newPage();
    await other.goto('/cases');
    await other.getByTestId('sign-out-button').click();
    await expect(other).toHaveURL(/\/login/);
    await proveAddress(other, 'ines.duarte@example.com');
    await expect(other.getByTestId('workspace-switcher')).toContainText('Duarte');
    await other.close();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const notice = page.getByTestId('account-changed');
    await expect(notice).toBeVisible();
    await expect(page.getByTestId('workspace-changed')).toHaveCount(0);
    await expectAccessible(page, 'someone else signed in');
    await maybeShot(page, 'cloud-account-changed.png', { fullPage: false });
    await page.getByTestId('account-changed-reload').click();
    await expect(notice).toBeHidden();
    await expect(page.getByTestId('workspace-switcher')).toContainText('Duarte');
    await context.close();
  });

  test('a server that cannot deliver sign-in codes says so, and opens on the password', async ({ page }) => {
    // As a production server with no mail server answers: its log never shows a code either.
    await page.route('**/api/setup/status', async (route) => {
      const response = await route.fetch();
      const status = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...status, claimed: true, codeDelivery: 'none', passwordLoginEnabled: true },
      });
    });
    await page.goto('/login');
    await expect(page.getByTestId('login-password-input')).toBeVisible();
    await page.getByTestId('tab-email-code').click();
    await expect(page.getByTestId('login-no-codes')).toContainText('no mail server is set up');
    await expect(page.getByTestId('login-no-codes')).toContainText('Sign in with your password');
    await expect(page.getByTestId('login-email-input')).toHaveCount(0);
    await maybeShot(page, 'login-no-codes.png', { fullPage: false });
  });

  test('a sign-in code for someone with an authenticator app goes on to ask for it', async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    // Answered as the server answers someone who has turned the app on.
    await page.route('**/api/auth/email-otp/send-verification-otp', (route) =>
      route.fulfill({ json: { success: true } }),
    );
    await page.route('**/api/auth/sign-in/email-otp', (route) =>
      route.fulfill({ json: { twoFactorRedirect: true, twoFactorMethods: ['totp'] } }),
    );
    await page.goto('/login');
    await page.getByTestId('login-email-input').fill('ines.duarte@example.com');
    await page.getByTestId('login-otp-submit').click();
    await page.getByTestId('login-otp-input').fill('123456');
    await page.getByTestId('login-otp-submit').click();
    await expect(page.getByTestId('totp-code-input')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByTestId('login-info')).toHaveCount(0);
    await maybeShot(page, 'login-code-then-authenticator.png', { fullPage: false });
    // Without the app, one of the recovery codes shown at set-up takes its place.
    await page.getByTestId('two-factor-use-recovery').click();
    await expect(page.getByLabel('Recovery code')).toBeVisible();
    await maybeShot(page, 'login-code-then-recovery.png', { fullPage: false });

    // A code that cannot reach the server says so, and the step can be tried again.
    let checks = 0;
    await page.route('**/api/auth/two-factor/verify-backup-code', (route) => {
      checks += 1;
      return route.abort('internetdisconnected');
    });
    await page.getByTestId('totp-code-input').fill('abcde-fghij');
    await page.getByTestId('totp-submit-button').click();
    await expect(page.getByTestId('login-error')).toContainText('could not be checked');
    await expect(page.getByTestId('totp-submit-button')).toBeEnabled();
    expect(checks).toBe(1);

    // Nor is it sent when the browser's session cannot be looked up first.
    await page.route('**/api/auth/get-session**', (route) =>
      route.fulfill({ status: 503, json: { message: 'Unavailable' } }),
    );
    await page.getByTestId('totp-submit-button').click();
    await expect(page.getByTestId('login-error')).toContainText('could not be checked');
    expect(checks).toBe(1);
    await page.unroute('**/api/auth/get-session**');

    // Once another tab has signed the browser in, the code is not sent: it would be checked
    // against that session instead, and a recovery code spent on it.
    let lookup = '';
    await page.route('**/api/auth/get-session**', (route) => {
      lookup = route.request().url();
      return route.fulfill({ json: { session: { id: 'ses_other' }, user: { id: 'usr_other' } } });
    });
    await page.getByTestId('totp-submit-button').click();
    await expect(page.getByTestId('login-error')).toContainText('Another tab signed this browser in');
    expect(checks).toBe(1);
    // The lookup only reads, so it writes no session cookie over the one another tab set.
    expect(new URL(lookup).searchParams.get('disableRefresh')).toBe('true');
    await maybeShot(page, 'login-second-step-already-signed-in.png', { fullPage: false });
    await context.close();
  });

  test('the operator claims the server with a password, and protects it with an authenticator app', async ({
    page,
    browser,
  }) => {
    const operator = { email: 'amara.okafor@example.com', password: 'OperatorPassphrase2026!' };
    await page.goto(`/setup?token=${E2E_SETUP_TOKEN}`);
    await page.getByTestId('setup-workspace-input').fill('Okafor Operations');
    await page.getByTestId('setup-name-input').fill('Amara Okafor');
    await page.getByTestId('setup-email-input').fill(operator.email);
    await page.getByTestId('setup-password-input').fill(operator.password);
    await page.getByTestId('setup-submit-button').click();
    await expect(page).toHaveURL(/\/cases/);
    await turnOnTwoFactor(page, browser, operator);
  });
});

test('a passwordless owner can sign in again and publish the open draft', async ({ page }) => {
  const email = 'editor@example.com';
  await page.goto('/login?new=1&next=%2Fnew-workspace');
  await proveAddress(page, email);
  await nameWorkspace(page, 'Specimen Studio', 'Alex Example');
  await page.goto('/flows');
  await page.getByTestId('select-workflow-kyc-standard').click();
  const name = page.getByTestId('workflow-name-input');
  await name.fill('Studio identity check');
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('step-up-confirm-button')).toBeFocused();

  await page.route(
    '**/api/security/confirm',
    (route) =>
      route.fulfill({
        status: 401,
        json: { error: 'sign_in_again', message: 'Sign in again to confirm it is you.' },
      }),
    { times: 1 },
  );
  await page.getByTestId('step-up-confirm-button').click();
  const again = page.getByTestId('step-up-sign-in-again');
  await expect(again).toHaveAttribute('target', '_blank');
  await maybeShot(page, 'cloud-publish-sign-in-again.png', { fullPage: false });
  const opened = page.context().waitForEvent('page');
  await again.click();
  const login = await opened;
  await proveAddress(login, email);
  await expect(login).toHaveURL(/\/cases$/);
  await login.close();

  await expect(name).toHaveValue('Studio identity check');
  await page.getByTestId('step-up-confirm-button').click();
  await expect(page.getByTestId('step-up-unlocked')).toBeVisible();
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('workflow-saved-banner')).toContainText('Published Studio identity check v2');
  await expect(name).toHaveValue('Studio identity check');
});
