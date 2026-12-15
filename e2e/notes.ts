import { expect, type Page } from '@playwright/test';
import { expectAccessible } from './accessibility.ts';
import { maybeShot } from './helpers.ts';

const NOTES = '[data-testid="case-section-notes"]';
const LIMIT = 10_000;

/**
 * On an open case page: a note written over two lines and added with the keyboard keeps its line
 * break, and a long one (such as a letter to the customer) shows how much room is left, and is
 * folded on the page until someone opens it.
 */
export async function writeNotes(page: Page): Promise<void> {
  const input = page.getByTestId('case-note-input');
  const notes = page.getByTestId('case-note');

  await input.fill(
    'Confirmed Dutch holding company UBO Lotte de Vries at 30%.\nRegistry extract dated this week.',
  );
  await input.press('ControlOrMeta+Enter');
  await expect(input).toHaveValue('');
  const first = notes.first();
  await expect(first).toContainText('Confirmed Dutch holding company UBO Lotte de Vries at 30%.');
  expect(await first.locator('p').nth(1).innerText()).toContain('30%.\nRegistry extract');

  const paragraph =
    'We reviewed the documents Kestrelmoor Trading Ltd sent and could not match the registered address to the trading address on the invoices.\n\n';
  const letter = paragraph
    .repeat(Math.ceil((LIMIT - 200) / paragraph.length))
    .slice(0, LIMIT - 200)
    .trimEnd();
  await input.fill(letter);
  await expect(page.getByTestId('case-note-remaining')).toHaveText(
    `${(LIMIT - letter.length).toLocaleString('en')} characters left`,
  );
  await page.getByTestId('add-note-button').click();
  await expect(notes).toHaveCount(2);

  const long = notes.first();
  const toggle = long.getByRole('button', { name: 'Show all' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const folded = (await long.boundingBox())?.height ?? 0;
  expect(folded).toBeLessThan(220);
  await expectAccessible(page, 'case notes', NOTES);
  await page.locator(NOTES).scrollIntoViewIfNeeded();
  await maybeShot(page, '25-case-notes-folded-desktop.png', { fullPage: false });

  await toggle.click();
  await expect(long.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  expect((await long.boundingBox())?.height ?? 0).toBeGreaterThan(folded * 3);
  await long.getByRole('button', { name: 'Show less' }).click();
}
