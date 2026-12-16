import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

/** Opens the workspace menu and picks a workspace by name. */
export async function switchWorkspace(page: Page, workspace: string): Promise<void> {
  await page.getByTestId('workspace-switcher').click();
  await page
    .getByTestId('workspace-menu')
    .getByRole('button', { name: new RegExp(workspace) })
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

/**
 * Two tabs of one browser share its session, which works in one workspace at a time. When the other
 * tab opens another workspace, this one, still showing the first, is stopped before it changes
 * anything, keeps its page, and can move back to carry on; the other tab is then stopped in turn.
 * `page` shows `here` on the Flows page with a flow selected; `there` is another of its workspaces.
 */
export async function staleTabIsStopped(page: Page, here: string, there: string): Promise<void> {
  const name = page.getByTestId('workflow-name-input');
  await name.fill(`${here} KYC`);
  await inView(page, false);

  const other = await page.context().newPage();
  await other.goto('/cases');
  await switchWorkspace(other, there);
  await expect(other).toHaveURL(/\/cases$/);
  await expect(other.getByTestId('workspace-switcher')).toContainText(there);
  await inView(other, false);

  // Publishing from the first tab now would land in the other workspace, so it is refused.
  await page.getByTestId('publish-workflow-button').click();
  const notice = page.getByTestId('workspace-changed');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(here);
  await maybeShot(page, 'cloud-workspace-changed.png', { fullPage: false });
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, 'cloud-workspace-changed-mobile.png', { fullPage: false });
  if (desktop) await page.setViewportSize(desktop);
  await page.getByTestId('workspace-changed-continue').click();
  await expect(notice).toBeHidden();
  await expect(name).toHaveValue(`${here} KYC`);
  await expect(page.getByTestId('workflow-unpublished')).toBeVisible();
  await page.getByTestId('publish-workflow-button').click();
  await expect(page.getByTestId('workflow-saved-banner')).toContainText('Published');
  await expect(page.getByTestId('workflow-unpublished')).toBeHidden();
  await inView(page, true);

  // The other tab, still showing the other workspace, is stopped in turn: choosing the workspace it
  // shows checks with the server, which opens the notice.
  await switchWorkspace(other, there);
  await expect(other.getByTestId('workspace-changed')).toContainText(there);
  await other.getByTestId('workspace-changed-open-other').click();
  await expect(other.getByTestId('workspace-changed')).toBeHidden();
  await expect(other.getByTestId('workspace-switcher')).toContainText(here);
  await other.close();
}
