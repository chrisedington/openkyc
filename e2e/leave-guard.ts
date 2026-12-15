import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';

const question = (page: Page) => page.getByRole('dialog', { name: 'Leave without publishing?' });

/** Whether closing the tab or reloading now would make the browser ask first. */
const unloadAsks = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

/**
 * With a flow edited and not published, leaving Flows by a link or the back button asks first.
 * Escape and Keep editing stay with the edit; Leave goes, and the edit is gone. Ends on Flows with
 * nothing edited.
 */
export async function leavingFlowsAsksFirst(page: Page): Promise<void> {
  const dialog = question(page);
  const name = page.getByTestId('workflow-name-input');
  // With nothing edited, leaving asks nothing. This also leaves a page in the console to go back to.
  await page.getByTestId('nav-cases').click();
  await expect(page).toHaveURL(/\/cases$/);
  await page.getByTestId('nav-flows').click();
  await expect(page).toHaveURL(/\/flows$/);
  expect(await unloadAsks(page)).toBe(false);
  await page.getByTestId('select-workflow-kyc-standard').click();
  const published = await name.inputValue();
  await name.fill(`${published} (edited)`);
  expect(await unloadAsks(page)).toBe(true);

  await page.getByTestId('nav-cases').click();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('leave-guard-what')).toHaveText(
    `${published} (edited) has changes that are not published. They are kept only on this page, so leaving drops them.`,
  );
  await expect(page.getByTestId('leave-guard-stay')).toBeFocused();
  await expectAccessible(page, 'leave without publishing', '[data-testid="leave-guard"]');
  await maybeShot(page, '26-leave-guard-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '26b-leave-guard-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/flows$/);
  await expect(name).toHaveValue(`${published} (edited)`);

  await page.goBack();
  await expect(dialog).toBeVisible();
  await page.getByTestId('leave-guard-stay').click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/flows$/);
  await expect(name).toHaveValue(`${published} (edited)`);

  await page.getByTestId('nav-cases').click();
  await page.getByTestId('leave-guard-leave').click();
  await expect(page).toHaveURL(/\/cases$/);
  await page.getByTestId('nav-flows').click();
  await expect(page).toHaveURL(/\/flows$/);
  await page.getByTestId('select-workflow-kyc-standard').click();
  await expect(name).toHaveValue(published);
  await expect(dialog).toBeHidden();
  expect(await unloadAsks(page)).toBe(false);
}

/** A policy edited and not published asks the same before Policies is left; staying keeps it. */
export async function leavingPoliciesAsksFirst(page: Page, policyName: string): Promise<void> {
  await page.getByTestId('nav-cases').click();
  await expect(page.getByTestId('leave-guard-what')).toContainText(`${policyName} has changes`);
  await page.getByTestId('leave-guard-stay').click();
  await expect(question(page)).toBeHidden();
  await expect(page).toHaveURL(/\/policies$/);
}
