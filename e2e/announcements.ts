import { expect, type Page } from '@playwright/test';

/** The applicant flow's status region: what a screen reader last heard without moving focus. */
export const announcer = (page: Page) => page.getByTestId('applicant-announcer');

/**
 * Sends a document photo the way a person does, with the visible button, so focus starts where
 * theirs would. `button` is the control that opens the file picker.
 */
export async function sendPhotoWith(page: Page, button: string, file: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId(button).click();
  await (await chooser).setFiles(file);
}

/** The status region is on the page before anything is said in it, so the first message is read. */
export async function expectAnnouncerReady(page: Page): Promise<void> {
  await expect(announcer(page)).toHaveAttribute('role', 'status');
  await expect(announcer(page)).toHaveText('');
}
