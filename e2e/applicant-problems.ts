import { expect, type Browser, type Page } from '@playwright/test';
import { expectAccessible, expectAccessibleScreen } from './accessibility.ts';
import { agreeToNotice, fixture, maybeShot } from './helpers.ts';
import { fillHomeAddress } from './address.ts';
import { announcer, sendPhotoWith } from './announcements.ts';
import { contextWithCamera } from './camera.ts';

/**
 * What an applicant on a phone meets when something goes wrong: a link that does not work, a file
 * that is not a photo, a photo the server cannot read, and a camera they refuse. Each screen says
 * what happened and what to do, and none leaves them stuck.
 */
export async function applicantProblemsSayWhatToDo(page: Page, browser: Browser): Promise<void> {
  const res = await page.request.post('/api/v1/cases', {
    data: { subjectType: 'person', person: { fullName: 'Ines Varrow-Hale', nationality: 'UTO' } },
  });
  expect(res.status()).toBe(201);
  const { applicantUrl } = (await res.json()) as { applicantUrl: string };

  const phone = await contextWithCamera(browser, { viewport: { width: 390, height: 844 } });
  // A camera the person refuses: the browser rejects the request as it does when access is blocked.
  await phone.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = () =>
      Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  const applicant = await phone.newPage();

  // A link that was never issued, or has gone.
  await applicant.goto(applicantUrl.replace(/[^/]+$/, 'x'.repeat(32)));
  await expect(applicant.getByTestId('applicant-link-unavailable')).toContainText(
    'Ask the business that sent it for a new one.',
  );
  await expectAccessible(applicant, 'link unavailable');
  await maybeShot(applicant, '24-applicant-link-unavailable-mobile.png');

  await applicant.goto(applicantUrl);
  await agreeToNotice(applicant);
  await fillHomeAddress(applicant);
  await expectAccessibleScreen(applicant, 'step-id-document', 'ID document');

  // A file that is not a photo is refused with a reason, and the person can choose another.
  const input = applicant.getByTestId('capture-id_front-file-input');
  await input.setInputFiles({
    name: 'passport.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\n% Not a photo\n%%EOF\n'),
  });
  await expect(applicant.getByTestId('capture-id_front-error')).toBeVisible({ timeout: 20_000 });
  // The refusal is an alert of its own; the status region no longer says it is uploading.
  await expect(announcer(applicant)).toHaveText('');
  // Nothing to go on to yet: the step's own button is the only one.
  await expect(applicant.getByTestId('applicant-next-button')).toHaveCount(0);
  await expectAccessible(applicant, 'ID document, not a photo');
  await maybeShot(applicant, '24a-applicant-not-a-photo-mobile.png');

  // A photo with no machine-readable zone in it: the server says what to retake, a screen reader
  // hears it, and focus moves to Retake as the button that was pressed gives way to the advice.
  await sendPhotoWith(applicant, 'capture-id_front-choose-file', fixture('person-a-portrait'));
  await expect(applicant.getByTestId('capture-id_front-retake-advice')).toBeVisible({ timeout: 30_000 });
  await expect(announcer(applicant)).toHaveText(/^This photo may be hard to check\..*two lines of code/);
  await expect(applicant.getByTestId('capture-id_front-retake')).toBeFocused();
  await expect(applicant.getByTestId('capture-id_front-retake')).toHaveAccessibleDescription(
    /two lines of code/,
  );
  await expectAccessible(applicant, 'ID document, retake');
  await maybeShot(applicant, '24b-applicant-retake-mobile.png');

  await sendPhotoWith(applicant, 'capture-id_front-retake', fixture('specimen-passport-photo'));
  await expect(applicant.getByTestId('capture-id_front-done')).toBeVisible({ timeout: 30_000 });
  await expect(applicant.getByTestId('capture-id_front-choose-file')).toBeFocused();
  await applicant.getByTestId('applicant-next-button').click();

  // A refused camera says how to allow it, offers to try again, and never traps the person.
  await expectAccessibleScreen(applicant, 'step-selfie', 'selfie');
  await applicant.getByTestId('liveness-start').click();
  await expect(applicant.getByTestId('liveness-problem')).toContainText('Camera access is blocked');
  await expect(applicant.getByTestId('liveness-start')).toHaveText(/Try again/);
  await expectAccessible(applicant, 'selfie, camera blocked');
  await maybeShot(applicant, '24c-applicant-camera-blocked-mobile.png');
  await applicant.getByTestId('liveness-no-camera').click();
  await expect(applicant.getByTestId('liveness-handed-off')).toBeVisible();
  await expect(applicant.getByTestId('applicant-next-button')).toBeEnabled();
  await maybeShot(applicant, '24d-applicant-no-selfie-mobile.png');
  await phone.close();
}
