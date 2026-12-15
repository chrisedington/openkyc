import { expect, type Page, type Response } from '@playwright/test';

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

/** Starts keeping every message the status region says; the function returned reads them back. */
export async function recordAnnouncements(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const region = document.querySelector('[data-testid="applicant-announcer"]');
    if (!region) throw new Error('The page has no status region.');
    const said: string[] = [];
    new MutationObserver(() => {
      if (region.textContent) said.push(region.textContent);
    }).observe(region, { childList: true, subtree: true, characterData: true });
    Object.assign(window, { openkycSaid: said });
  });
  return () => page.evaluate(() => (window as Window & { openkycSaid?: string[] }).openkycSaid ?? []);
}

/**
 * The selfie's first frames say the face comes and goes, faster than once a second, then that it
 * has gone for about two seconds; after that the frames reach the server and its answers count.
 * Those first answers are made up here rather than sent on to the server, because WebKit hands an
 * intercepted upload over without its file part.
 */
export async function unsteadyFaceHints(page: Page): Promise<void> {
  let steps: unknown = [];
  const readChallenge = (response: Response) => {
    if (response.request().method() !== 'POST' || !new URL(response.url()).pathname.endsWith('/liveness'))
      return;
    void response
      .json()
      .then((body: { steps?: unknown }) => {
        steps = body.steps ?? steps;
      })
      .catch(() => undefined);
  };
  page.on('response', readChallenge);
  let frame = 0;
  await page.route('**/liveness/*/frames', async (route) => {
    frame += 1;
    const hint = frame <= 4 && frame % 2 === 0 ? 'hold_still' : 'no_face';
    await route.fulfill({ json: { state: 'active', hint, steps, stepIndex: 0 } });
    if (frame === 10) {
      page.off('response', readChallenge);
      await page.unroute('**/liveness/*/frames');
    }
  });
}
