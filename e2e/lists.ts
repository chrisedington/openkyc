import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

const csvFile = (name: string, rows: string[]) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(['id,name,type,program,nationality,birth_year', ...rows].join('\n')),
});

/**
 * A new workspace has nothing to screen against: the queue says so and leads to the lists page, where
 * an admin imports a list, replaces one from its row, and removes one. Leaves `listName` loaded.
 */
export async function importListFromConsole(page: Page, listName: string, rows: string[]) {
  await page.goto('/screening');
  await expect(page.getByTestId('screening-no-lists')).toBeVisible();
  await maybeShot(page, '02-screening-no-lists-desktop.png');
  await page.getByTestId('screening-import-list').click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByTestId('lists-empty')).toBeVisible();
  await maybeShot(page, '02a-lists-empty-desktop.png');

  // A file without a header row is refused with what to change, and nothing is imported.
  const name = page.getByTestId('list-name-input');
  const file = page.getByTestId('list-file-input');
  const importButton = page.getByTestId('list-import-button');
  const result = page.getByTestId('list-import-result');
  await name.fill(listName);
  await file.setInputFiles({
    name: 'no-header.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(rows.join('\n')),
  });
  // The picker is cleared each time, so choosing the same file again, once fixed, still counts.
  await expect(file).toHaveValue('');
  await importButton.click();
  await expect(result).toContainText('The first row must name the columns');
  await expect(page.getByTestId('lists-empty')).toBeVisible();

  await file.setInputFiles(csvFile('list.csv', rows));
  await importButton.click();
  await expect(result).toContainText(
    `Imported ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'} into ${listName}`,
  );
  await expect(page.getByTestId(`list-row-${listName}`)).toContainText(/1 person · 0 businesses · updated/);

  // A second list, with a row the file left without a name: the answer names its line.
  const other = 'Old watch list';
  await name.fill(other);
  await file.setInputFiles(
    csvFile('old.csv', [
      '1,Invented Watch Person,individual,,UTO,1970',
      '2,,individual,,,',
      '3,Invented Watch Co,entity,,,',
    ]),
  );
  await importButton.click();
  await expect(result).toContainText('Imported 2 entries into Old watch list. Row 3 had no id or no name');
  await maybeShot(page, '02b-lists-desktop.png');

  // Replace from the row: it names the list in the form and opens the file picker.
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId(`list-replace-${other}`).click();
  await (await chooser).setFiles(csvFile('old-v2.csv', ['1,Invented Watch Person,individual,,UTO,1970']));
  await expect(name).toHaveValue(other);
  await expect(importButton).toHaveText('Replace list');
  await importButton.click();
  await expect(result).toContainText('Imported 1 entry into Old watch list, replacing 2.');
  await expect(page.getByTestId(`list-row-${other}`)).toContainText('1 person · 0 businesses');

  // Removing asks first, inline, and can be called off.
  await page.getByTestId(`list-remove-${other}`).click();
  await maybeShot(page, '02c-lists-remove-desktop.png');
  await page.getByTestId(`list-remove-cancel-${other}`).click();
  await page.getByTestId(`list-remove-${other}`).click();
  await page.getByTestId(`list-remove-confirm-${other}`).click();
  await expect(page.getByTestId(`list-row-${other}`)).toHaveCount(0);
  await expect(page.getByTestId('list-removed-notice')).toContainText('Removed Old watch list.');
  await expect(page.getByTestId('list-import-result')).toHaveCount(0);
  await expect(page.getByTestId(`list-row-${listName}`)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await maybeShot(page, '02d-lists-mobile.png');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Providers names how many entries screening holds and leads back here.
  await page.goto('/providers');
  await expect(page.getByTestId('providers-lists-link')).toHaveText('Manage lists · 1 entry');
  await maybeShot(page, '02e-providers-desktop.png', { fullPage: false });
  await page.getByTestId('provider-openrouter').scrollIntoViewIfNeeded();
  await maybeShot(page, '02g-providers-models-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('providers-lists-link').scrollIntoViewIfNeeded();
  await maybeShot(page, '02f-providers-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/cases');
}

/** Someone who is not an admin sees the lists, and no way to change them. */
export async function expectListsReadOnly(page: Page, listName: string) {
  await page.goto('/lists');
  await expect(page.getByTestId(`list-row-${listName}`)).toBeVisible();
  await expect(page.getByTestId('lists-page')).toContainText(
    'Admins of this workspace import and remove lists.',
  );
  await expect(page.getByTestId('list-import-form')).toHaveCount(0);
  await expect(page.getByTestId(`list-remove-${listName}`)).toHaveCount(0);
  await maybeShot(page, '14g-lists-reviewer-mobile.png');
}
