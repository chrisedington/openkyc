import { expect, type Page } from '@playwright/test';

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
 * The Providers page shows only the summary model, but a save replaces a provider's settings whole.
 * Turning a provider on and off there keeps the judging models and base URL it does not show, and
 * an emptied model field clears the model. Leaves Ollama off and the page on the case queue.
 */
export async function expectProviderSaveKeepsSettings(page: Page) {
  const unshown = { judgeModelIds: ['judge-a', 'judge-b'], baseUrl: 'http://127.0.0.1:11434/v1' };
  const seeded = await page.request.put('/api/v1/providers', {
    data: { family: 'model', provider: 'ollama', enabled: false, settings: unshown },
  });
  expect(seeded.ok()).toBe(true);

  await page.goto('/providers');
  await page.getByTestId('provider-model-ollama').fill('llama3.2');
  await page.getByTestId('provider-save-ollama').click();
  // The button toggles from what the page last loaded, so wait for it to show the save first.
  await expect(page.getByTestId('provider-save-ollama')).toHaveText('Disable');
  await expect.poll(async () => (await savedOllama(page))?.enabled).toBe(true);
  expect((await savedOllama(page))?.settings).toEqual({ ...unshown, modelId: 'llama3.2' });

  await page.getByTestId('provider-model-ollama').fill('');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-save-ollama')).toHaveText('Enable');
  await expect.poll(async () => (await savedOllama(page))?.enabled).toBe(false);
  expect((await savedOllama(page))?.settings).toEqual(unshown);
  await page.goto('/cases');
}
