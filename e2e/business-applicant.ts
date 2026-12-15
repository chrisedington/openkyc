import { expect, type Browser, type Page } from '@playwright/test';
import { announcer } from './announcements.ts';
import { agreeToNotice } from './helpers.ts';

/** A business applicant's steps after the notice: the registry, its owners, a document and the questions. */
export async function finishBusinessSteps(applicant: Page): Promise<void> {
  await applicant.getByTestId('applicant-registry-lookup').click();
  await applicant.getByTestId('applicant-next-button').click();
  await expect(applicant.getByTestId('step-ownership')).toBeVisible();
  await applicant.getByTestId('applicant-next-button').click();
  await applicant.getByTestId('capture-corporate_document-file-input').setInputFiles({
    name: 'certificate-of-incorporation.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n% Fictional certificate for an invented company\n%%EOF\n'),
  });
  await expect(applicant.getByTestId('capture-corporate_document-done')).toBeVisible();
  await applicant.getByTestId('applicant-next-button').click();
  await applicant.getByTestId('q-field-industry').selectOption('logistics');
  await applicant.getByTestId('q-field-operating_countries').fill('GB, NL');
  await applicant.getByTestId('q-field-expected_annual_volume_usd').fill('250000');
  await applicant.getByTestId('q-bool-regulated_entity-false').click();
  await applicant.getByTestId('applicant-next-button').click();
}

/**
 * Stay here stops the trip back to the business, which is what makes the countdown a time limit
 * the applicant can turn off: the countdown goes, focus moves to the way back, the status region
 * stops saying it will go, and long after the countdown would have ended the page is still there.
 */
export async function stayHereKeepsThePage(browser: Browser, applicantUrl: string): Promise<void> {
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const applicant = await phone.newPage();
    await applicant.clock.install();
    await applicant.goto(applicantUrl);
    await agreeToNotice(applicant);
    await finishBusinessSteps(applicant);
    await expect(applicant.getByTestId('applicant-return-countdown')).toBeVisible({ timeout: 20_000 });
    const finished = applicant.url();
    await applicant.getByTestId('applicant-return-stay').click();
    await expect(applicant.getByTestId('applicant-return-countdown')).toHaveCount(0);
    await expect(applicant.getByTestId('applicant-return')).toBeFocused();
    await expect(announcer(applicant)).toHaveText('');
    await applicant.clock.fastForward('01:00');
    await expect(applicant.getByTestId('applicant-complete-screen')).toBeVisible();
    expect(applicant.url()).toBe(finished);
  } finally {
    await phone.close();
  }
}
