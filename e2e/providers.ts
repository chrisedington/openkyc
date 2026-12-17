import { expect, type Page } from '@playwright/test';
import { Pool } from 'pg';
import type { TextModelList, TextModelOption } from '../packages/core/src/model-choice.ts';
import { maybeShot } from './helpers.ts';
import { E2E_DB_URL } from './settings.ts';

export { expectRecordChecksToggle } from './record-checks.ts';

interface SavedProvider {
  provider: string;
  enabled: boolean;
  settings: Record<string, unknown>;
}

const model = (
  id: string,
  name: string,
  contextWindow: number,
  pricePerMillion: { input: number; output: number },
  structuredOutput: boolean,
): TextModelOption => ({
  id,
  name,
  vendor: id.split('/')[0] ?? null,
  contextWindow,
  pricePerMillion,
  structuredOutput,
});

/** Models as Vercel AI Gateway lists them, and one that cannot answer in a fixed shape. */
const LISTED = [
  model('example/plain-chat', 'Plain Chat', 32_000, { input: 0.1, output: 0.2 }, false),
  model('anthropic/claude-opus-5.5', 'Claude Opus 5.5', 1_000_000, { input: 4, output: 20 }, true),
  model('openai/gpt-6.3-astra', 'GPT-6.3 Astra', 1_050_000, { input: 8, output: 40 }, true),
  model('google/gemini-4-carbon', 'Gemini 4 Carbon', 1_048_576, { input: 4, output: 20 }, true),
];

const listing = (provider: TextModelList['provider'], models: TextModelOption[]): TextModelList => ({
  provider,
  models,
  fetchedAt: '2026-12-16T09:00:00.000Z',
});

/** Every provider's list as the server answers when it cannot reach it, so no journey goes online. */
async function modelListsUnreachable(page: Page) {
  await page.route('**/api/v1/providers/*/models', (route) =>
    route.fulfill({
      status: 502,
      json: {
        error: 'models_unavailable',
        message: 'The list of models did not load. Type a model id instead.',
      },
    }),
  );
}

async function savedOllama(page: Page): Promise<SavedProvider | undefined> {
  const res = await page.request.get('/api/v1/providers');
  const body = (await res.json()) as { configured: SavedProvider[] };
  return body.configured.find((c) => c.provider === 'ollama');
}

/**
 * An admin turns a local model on, has it write summaries and judge with another, and turns it off
 * again. The switch keeps the saved models; Save keeps the switch as it is; the
 * page says who judges at each step, as the server decides it. Leaves Ollama off and the page on
 * the case queue. Runs before any case is open, so no investigation sees the model.
 */
export async function expectProviderSaveKeepsSettings(page: Page) {
  const models = { judgeModelIds: ['judge-a', 'judge-b'] };
  await modelListsUnreachable(page);
  const seeded = await page.request.put('/api/v1/providers', {
    data: { family: 'model', provider: 'ollama', enabled: false, settings: models },
  });
  expect(seeded.ok()).toBe(true);

  // A failed load says so and offers another try.
  await page.route('**/api/v1/providers', (route) => route.abort(), { times: 1 });
  await page.goto('/providers');
  await expect(page.getByTestId('providers-load-error')).toBeVisible();
  await maybeShot(page, '02k-providers-load-error-desktop.png', { fullPage: false });
  await page.getByTestId('providers-retry').click();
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
  expect((await savedOllama(page))?.settings).toEqual(models);

  // Save appears once something changed. It keeps the provider on, and the list's check shows beside it.
  await expect(page.getByTestId('provider-save-ollama')).toHaveCount(0);
  await page.getByTestId('provider-model-ollama').fill('llama3.2');
  await page.getByTestId('provider-judge-ollama-1').fill('judge-a');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-judges-error-ollama')).toHaveText('List each model once.');
  await maybeShot(page, '02l-providers-judges-error-desktop.png', { fullPage: false });
  await page.getByTestId('provider-judge-ollama-1').fill('judge-c');
  await page.getByTestId('provider-save-ollama').click();
  await expect(page.getByTestId('provider-saved-ollama')).toBeVisible();
  await expect(page.getByTestId('model-plan-summary')).toHaveText(
    'llama3.2 via Ollama writes reviewer summaries.',
  );
  expect(await savedOllama(page)).toMatchObject({
    enabled: true,
    settings: { judgeModelIds: ['judge-a', 'judge-c'], modelId: 'llama3.2' },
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
  expect((await savedOllama(page))?.settings).toEqual({ judgeModelIds: ['judge-a', 'judge-c'] });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(judges).toContainText('The built-in rules make the judgments');

  await expectKeySaves(page);
  await chooseModelsFromTheList(page);
  await page.goto('/cases');
}

/**
 * An admin chooses Vercel AI Gateway's models from its list: the summary by typing and the
 * keyboard, the judges with the recommended setup. A model that cannot judge says so and comes
 * last, and a recommended model a list lacks is named before saving. Saved with the provider off,
 * so no case reaches it.
 */
async function chooseModelsFromTheList(page: Page) {
  const p = 'vercel_ai_gateway';
  await page.route(`**/api/v1/providers/${p}/models`, (route) => route.fulfill({ json: listing(p, LISTED) }));
  await page.getByTestId(`provider-key-${p}`).fill('vg-test-key');
  const summary = page.getByTestId(`provider-model-${p}`);
  const popup = page.getByTestId(`provider-model-${p}-popup`);
  await summary.click();
  await expect(page.getByTestId(`provider-model-${p}-option-anthropic/claude-opus-5.5`)).toContainText(
    '1M context · $4 in · $20 out per 1M',
  );
  await summary.press('Escape');
  await expect(popup).toBeHidden();

  // Typing narrows the list, and offers what was typed; the arrows and Enter choose, without saving.
  await summary.fill('astra');
  await expect(page.getByTestId(`provider-model-${p}-use-typed`)).toContainText('Use astra as typed');
  await expect(popup.getByRole('option')).toHaveCount(2);
  await summary.press('ArrowDown');
  await summary.press('ArrowDown');
  await summary.press('Enter');
  await expect(summary).toHaveValue('openai/gpt-6.3-astra');
  await expect(popup).toBeHidden();
  await expect(page.getByTestId(`provider-saved-${p}`)).toHaveCount(0);

  await page.getByTestId(`provider-judge-add-${p}`).click();
  const judge = page.getByTestId(`provider-judge-${p}-0`);
  await judge.click();
  const last = page.getByTestId(`provider-judge-${p}-0-popup`).getByRole('option').last();
  await expect(last).toContainText('Plain Chat');
  await expect(last).toContainText('Unsuitable');
  await expect(page.getByTestId(`provider-judge-${p}-0-unsuitable-note`)).toBeVisible();
  await page.getByTestId(`provider-${p}`).scrollIntoViewIfNeeded();
  await maybeShot(page, '02n-providers-model-list-desktop.png', { fullPage: false });
  await judge.press('Escape');

  await page.getByTestId(`provider-recommended-use-${p}`).click();
  const filled = page.getByTestId(`provider-recommended-filled-${p}`);
  await expect(filled).toHaveText('Recommended models filled in. Save to use them.');
  await expect(summary).toHaveValue('anthropic/claude-opus-5.5');
  for (const [i, id] of [
    'anthropic/claude-opus-5.5',
    'openai/gpt-6.3-astra',
    'google/gemini-4-carbon',
  ].entries())
    await expect(page.getByTestId(`provider-judge-${p}-${i}`)).toHaveValue(id);
  await expect(page.getByTestId(`provider-recommended-missing-${p}`)).toHaveCount(0);
  // A listed model shows by name, its id beside it and its context and price beneath; the value stays the id.
  await expect(page.getByTestId(`provider-model-${p}-chosen`)).toContainText('Claude Opus 5.5');
  await expect(page.getByTestId(`provider-model-${p}-details`)).toContainText(
    '1M context · $4 in · $20 out per 1M',
  );
  await expect(page.getByTestId(`provider-judge-${p}-1-chosen`)).toContainText('GPT-6.3 Astra');
  await expect(page.getByTestId(`provider-judge-${p}-2-chosen`)).toContainText('Gemini 4 Carbon');
  await summary.focus();
  await expect(page.getByTestId(`provider-model-${p}-chosen`)).toBeHidden();
  await summary.blur();
  await maybeShot(page, '02o-providers-recommended-desktop.png', { fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await summary.click();
  await expect(popup).toBeVisible();
  await maybeShot(page, '02p-providers-model-list-mobile.png', { fullPage: false });
  await summary.press('Escape');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByTestId(`provider-save-${p}`).click();
  await expect(page.getByTestId(`provider-saved-${p}`)).toBeVisible();
  await expect(filled).toHaveText('The recommended models are saved.');
  await expect(page.getByTestId(`provider-switch-${p}`)).toHaveAttribute('aria-checked', 'false');

  // A list that loads on a second try is checked against the setup.
  await page.route('**/api/v1/providers/openrouter/models', (route) =>
    route.fulfill({ json: listing('openrouter', LISTED.slice(0, 3)) }),
  );
  await page.getByTestId('provider-models-retry-openrouter').click();
  await expect(page.getByTestId('provider-models-unavailable-openrouter')).toHaveCount(0);
  // An id the list lacks shows as typed.
  await expect(page.getByTestId('provider-judge-openrouter-0')).toHaveValue('vendor/judge');
  await expect(page.getByTestId('provider-judge-openrouter-0-chosen')).toHaveCount(0);
  await page.getByTestId('provider-recommended-use-openrouter').click();
  await expect(page.getByTestId('provider-recommended-missing-openrouter')).toContainText(
    'OpenRouter does not list google/gemini-4-carbon today',
  );
}

/** Leaves a provider's stored key unreadable, as a damaged value or a partial restore would. */
async function breakStoredKey(provider: string) {
  const pool = new Pool({ connectionString: E2E_DB_URL, max: 1 });
  try {
    await pool.query(
      "UPDATE provider_configs SET encrypted_credentials = 'not-a-ciphertext' WHERE provider = $1",
      [provider],
    );
  } finally {
    await pool.end();
  }
}

/**
 * Saving a key lets a provider be switched on, and a text-model provider's key and models save
 * together. Both stay off, so no case reaches them.
 */
async function expectKeySaves(page: Page) {
  await page.getByTestId('provider-key-uk-companies-house').fill('ch-test-key');
  await page.getByTestId('provider-save-uk-companies-house').click();
  await expect(page.getByTestId('provider-saved-uk-companies-house')).toBeVisible();
  await expect(page.getByTestId('provider-switch-uk-companies-house')).toBeEnabled();
  await expect(page.getByTestId('provider-needs-key-uk-companies-house')).toHaveCount(0);
  await expect(page.getByTestId('provider-key-uk-companies-house')).toHaveAttribute(
    'placeholder',
    'Saved · type a new key to replace it',
  );

  // A saved key the server cannot read counts as none, says so, and is fixed by saving it again.
  await breakStoredKey('uk-companies-house');
  await page.reload();
  await expect(page.getByTestId('provider-key-unreadable-uk-companies-house')).toBeVisible();
  await expect(page.getByTestId('provider-switch-uk-companies-house')).toBeDisabled();
  await page.getByTestId('provider-uk-companies-house').scrollIntoViewIfNeeded();
  await maybeShot(page, '02m-providers-key-unreadable-desktop.png', { fullPage: false });
  await page.getByTestId('provider-key-uk-companies-house').fill('ch-test-key');
  await page.getByTestId('provider-save-uk-companies-house').click();
  await expect(page.getByTestId('provider-saved-uk-companies-house')).toBeVisible();
  await expect(page.getByTestId('provider-key-unreadable-uk-companies-house')).toHaveCount(0);
  await expect(page.getByTestId('provider-switch-uk-companies-house')).toBeEnabled();

  await page.getByTestId('provider-key-openrouter').fill('or-test-key');
  await page.getByTestId('provider-judge-add-openrouter').click();
  await page.getByTestId('provider-judge-openrouter-0').fill('vendor/judge');
  // A list that does not load leaves a plain field, and says so once.
  await expect(page.getByTestId('provider-models-unavailable-openrouter')).toContainText(
    'Type a model id instead.',
  );
  await page.getByTestId('provider-save-openrouter').click();
  await expect(page.getByTestId('provider-saved-openrouter')).toBeVisible();
  await expect(page.getByTestId('provider-switch-openrouter')).toBeEnabled();
  await expect(page.getByTestId('provider-judge-openrouter-0')).toHaveValue('vendor/judge');
  // Off, it judges nothing.
  await expect(page.getByTestId('model-plan-judges')).toContainText('The built-in rules make the judgments');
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
  // What each check uses is for everyone; where a key is made is for whoever can save one.
  await expect(page.getByTestId('providers-readiness')).toBeVisible();
  await expect(page.getByTestId('provider-link-openrouter')).toHaveCount(0);
  await expect(page.getByTestId('providers-lists-link')).toHaveText(/^See lists · /);
  await maybeShot(page, '14i-providers-reviewer-mobile.png');
}
