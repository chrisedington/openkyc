import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** Opens the workspace menu and picks a workspace by name. */
export async function switchWorkspace(page: Page, workspace: string): Promise<void> {
  await page.getByTestId('workspace-switcher').click();
  await page
    .getByTestId('workspace-menu')
    .getByRole('menuitemradio', { name: new RegExp(workspace) })
    .click();
}

/**
 * Marks the tab as out of view or back in it, as moving between tabs does. A console refreshes
 * itself only while it is in view, so a tab out of view waits, as a background tab would.
 */
async function inView(page: Page, visible: boolean): Promise<void> {
  await page.evaluate((shown) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (shown ? 'visible' : 'hidden'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visible);
}

/** The workspace the browser's session is in now, whatever the tab shows. */
async function sessionWorkspace(page: Page): Promise<string> {
  const answer = await page.evaluate(async () => {
    const res = await fetch('/api/security/me', { credentials: 'include' });
    return { status: res.status, body: (await res.json()) as { tenant?: { id?: unknown } } };
  });
  expect(answer.status).toBe(200);
  const id = answer.body.tenant?.id;
  expect(typeof id === 'string' && id.length > 0).toBe(true);
  return String(id);
}

/** Moves the browser's session to another workspace, as a switch in another tab does. */
async function moveSession(page: Page, workspaceId: string): Promise<void> {
  const status = await page.evaluate(async (organizationId) => {
    const res = await fetch('/api/security/switch-workspace', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizationId }),
    });
    return res.status;
  }, workspaceId);
  expect(status).toBe(200);
}

/**
 * Two tabs of one browser share its session, which works in one workspace at a time. When the other
 * tab opens another workspace, this one, still showing the first, is stopped before it changes
 * anything, keeps its page, and can move back to carry on, even when the other tab moves the session
 * again meanwhile. The other tab is then stopped in turn, and its page fills in once it moves back.
 * `page` shows `here` on the Flows page with a flow selected; `there` is another of its workspaces.
 * It ends showing `there`.
 */
export async function staleTabIsStopped(page: Page, here: string, there: string): Promise<void> {
  const name = page.getByTestId('workflow-name-input');
  await name.fill(`${here} KYC`);
  // Out of view until the end, so the console's own refreshing does not pick the moment it is stopped.
  await inView(page, false);

  const other = await page.context().newPage();
  await other.goto('/cases');
  await switchWorkspace(other, there);
  await expect(other).toHaveURL(/\/cases$/);
  await expect(other.getByTestId('workspace-switcher')).toContainText(there);
  await inView(other, false);
  const thereId = await sessionWorkspace(other);

  // Publishing from the first tab now would land in the other workspace, so it is refused.
  const publish = page.getByTestId('publish-workflow-button');
  await publish.click();
  const notice = page.getByTestId('workspace-changed');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(here);
  await maybeShot(page, 'cloud-workspace-changed.png', { fullPage: false });
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, 'cloud-workspace-changed-mobile.png', { fullPage: false });
  if (desktop) await page.setViewportSize(desktop);

  // Moving back lands, but the other tab moves the session again before this one hears so. The
  // notice comes back over the same page, its edit kept; meanwhile the other choice waits.
  let landed = () => {};
  let answer = () => {};
  const movedBack = new Promise<void>((resolve) => (landed = resolve));
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route(
    '**/api/security/switch-workspace',
    async (route) => {
      const response = await route.fetch();
      landed();
      await answered;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.getByTestId('workspace-changed-continue').click();
  await movedBack;
  await expect(page.getByTestId('workspace-changed-open-other')).toBeDisabled();
  await moveSession(other, thereId);
  const refused = page.waitForResponse((r) => r.url().endsWith('/api/security/me') && r.status() === 409);
  answer();
  await refused;
  await expect(notice).toBeVisible();
  await expect(page.getByTestId('workspace-changed-open-other')).toBeEnabled();
  await expect(name).toHaveValue(`${here} KYC`);

  // The read that checks the move fails this time, as on a dropped connection: the page stays as it is.
  await page.route('**/api/security/me', (route) => route.abort('internetdisconnected'), { times: 1 });
  await page.getByTestId('workspace-changed-continue').click();
  await expect(notice).toBeHidden();
  await expect(name).toHaveValue(`${here} KYC`);
  await expect(page.getByTestId('workflow-unpublished')).toBeVisible();
  await publish.click();
  await expect(page.getByTestId('workflow-saved-banner')).toContainText('Published');
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();

  // The other tab, still showing the other workspace, is stopped in turn when it opens a page. Once
  // it moves back, the page it could not read fills in where it is.
  // From the keyboard, so focus is on the link in every browser; it goes back there after the choice.
  const flows = other.getByTestId('nav-flows');
  await flows.focus();
  await other.keyboard.press('Enter');
  await expect(other.getByTestId('workspace-changed')).toContainText(there);
  await other.getByTestId('workspace-changed-continue').click();
  await expect(other.getByTestId('workspace-changed')).toBeHidden();
  await expect(flows).toBeFocused();
  await expect(other.getByTestId('select-workflow-kyc-standard')).toBeVisible();
  await expect(other.getByTestId('workflows-load-error')).toHaveCount(0);
  await expect(other.getByTestId('workspace-switcher')).toContainText(there);
  await other.close();

  // Now the first tab is the one left behind. Choosing the workspace it shows checks with the
  // server, and it opens the workspace the other tab chose instead.
  await switchWorkspace(page, here);
  await expect(notice).toContainText(here);
  await page.getByTestId('workspace-changed-open-other').click();
  await expect(notice).toBeHidden();
  await expect(page.getByTestId('workspace-switcher')).toContainText(there);
}
