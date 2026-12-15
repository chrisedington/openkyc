import { expect, type Page } from '@playwright/test';
import { maybeShot } from './helpers.ts';

interface SavedProvider {
  provider: string;
  enabled: boolean;
  settings: Record<string, unknown>;
}

async function savedOllama(page: Page): Promise<SavedProvider | undefined> {
  const res = await page.request.get('/api/v1/providers');
  const body = (await res.json()) as { configured: SavedProvider[] };
  return body.configured.find((c) => c.provider === 'ollama');
}

/**
 * An admin turns a local model on, has it write summaries and judge with another, and turns it off
 * again. The switch keeps the settings the form does not show; Save keeps the switch as it is; the
 * page says who judges at each step, as the server decides it. Leaves Ollama off and the page on
 * the case queue. Runs before any case is open, so no investigation sees the model.
 */
export async function expectProviderSaveKeepsSettings(page: Page) {
  const unshown = { judgeModelIds: ['judge-a', 'judge-b'], baseUrl: 'http://127.0.0.1:11434/v1' };
  const seeded = await page.request.put('/api/v1/providers', {
    data: { family: 'model', provider: 'ollama', enabled: false, settings: unshown },
  });
  expect(seeded.ok()).toBe(true);

  await page.goto('/providers');
  const judges = page.getByTestId('model-plan-judges');
  await expect(judges).toContainText('The built-in rules make the judgments');
  // A provider that needs a key cannot be switched on, and offers no models, until it has one.
  await expect(page.getByTestId('provider-switch-openrouter')).toBeDisabled();
  await expect(page.getByTestId('provider-needs-key-openrouter')).toHaveText(
    'Save an API key to turn this on.',
  );
  await expect(page.getByTestId('provider-judges-openrouter')).toHaveCount(0);
  // Typing a key offers them, to save together.
  await page.getByTestId('provider-key-openrouter').fill('or-test-key');
  await expect(page.getByTestId('provider-judges-openrouter')).toBeVisible();
  await page.getByTestId('provider-key-openrouter').fill('');
  await expect(page.getByTestId('provider-judges-openrouter')).toHaveCount(0);
  await page.getByTestId('provider-openrouter').scrollIntoViewIfNeeded();
  await maybeShot(page, '02h-providers-models-off-desktop.png', { fullPage: false });

  const toggle = page.getByTestId('provider-switch-ollama');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(judges).toContainText('2 models judge together: judge-a via Ollama, judge-b via Ollama');
  expect((await savedOllama(page))?.settings).toEqual(unshown);

  // Save appears once something changed. It keeps the provider on, and the list's check shows beside it.
  await expect(page.getByTestId('provider-save-ollama')).toHaveCount(0);
  await page.getByTestId('provider-model-ollama').fill('llama3.2');
  await page.getByTestId('provider-judge-ollama-1').fill('judge-a');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-judges-error-ollama')).toHaveText('List each model once.');
  await page.getByTestId('provider-judge-ollama-1').fill('judge-c');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-saved-ollama')).toBeVisible();
  await expect(page.getByTestId('model-plan-summary')).toHaveText(
    'llama3.2 via Ollama writes reviewer summaries.',
  );
  expect(await savedOllama(page)).toMatchObject({
    enabled: true,
    settings: { ...unshown, judgeModelIds: ['judge-a', 'judge-c'], modelId: 'llama3.2' },
  });
  await page.getByTestId('provider-ollama').scrollIntoViewIfNeeded();
  await maybeShot(page, '02i-providers-models-judging-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('model-plan').scrollIntoViewIfNeeded();
  await maybeShot(page, '02j-providers-models-judging-mobile.png', { fullPage: false });
  await page.setViewportSize({ width: 1440, height: 900 });

  // An emptied summary field clears the model; the judges stay.
  await page.getByTestId('provider-model-ollama').fill('');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-saved-ollama')).toBeVisible();
  expect((await savedOllama(page))?.settings).toEqual({ ...unshown, judgeModelIds: ['judge-a', 'judge-c'] });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(judges).toContainText('The built-in rules make the judgments');
  await page.goto('/cases');
}

/** Someone who is not an admin sees who judges, and nothing they can change. */
export async function expectProvidersReadOnly(page: Page) {
  await page.goto('/providers');
  await expect(page.getByTestId('providers-read-only')).toBeVisible();
  await expect(page.getByTestId('model-plan-judges')).toContainText('The built-in rules');
  await expect(page.getByTestId('provider-switch-gdelt-media')).toBeDisabled();
  await expect(page.getByTestId('provider-switch-ollama')).toBeDisabled();
  await expect(page.getByTestId('provider-model-ollama')).toHaveCount(0);
  await expect(page.getByTestId('provider-key-openrouter')).toHaveCount(0);
  await maybeShot(page, '14i-providers-reviewer-mobile.png');
}
