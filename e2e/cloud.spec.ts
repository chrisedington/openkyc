import { expect, test, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { mailCount, maybeShot, nextSignInCode } from './helpers.ts';
import { E2E_CLOUD_PORT } from './settings.ts';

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
    const switchTo = async (workspace: string) => {
      await page.getByTestId('workspace-switcher').click();
      await page
        .getByTestId('workspace-menu')
        .getByRole('button', { name: new RegExp(workspace) })
        .click();
    };
    await switchTo('Duarte Payments');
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
    await switchTo('Duarte Payments');
    await page.getByTestId('leave-guard-leave').click();
    await expect(page.getByTestId('switch-workspace')).toBeVisible();
    await page.evaluate(() => history.back());
    await expect(page.getByTestId('switch-workspace-held')).toBeVisible();
    // A switch that does not settle offers a way on rather than holding the person there.
    await page.clock.fastForward(8_000);
    await page.clock.resume();
    await expect(page.getByTestId('switch-workspace-open-console')).toBeVisible();
    release();
    await expect(page).toHaveURL(/\/cases$/);
    await page.unroute('**/api/security/switch-workspace');
    await expect(page.getByTestId('workspace-switcher')).toContainText('Duarte Payments');
    await page.getByTestId('nav-flows').click();
    await page.getByTestId('select-workflow-kyc-standard').click();
    await expect(name).not.toHaveValue('Duarte Labs KYC');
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
});
