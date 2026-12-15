import { describe, expect, it } from 'vitest';
import { planModels, type ProviderSetup } from '../src/index.ts';

const setup = (over: Partial<ProviderSetup> & Pick<ProviderSetup, 'family' | 'provider'>): ProviderSetup => ({
  enabled: true,
  hasKey: true,
  settings: {},
  ...over,
});

describe('who judges and who writes summaries', () => {
  it('leaves both to the built-in rules when nothing is on', () => {
    expect(planModels([])).toEqual({ judges: [], summary: null });
    expect(
      planModels([
        setup({
          family: 'model',
          provider: 'openrouter',
          enabled: false,
          settings: { modelId: 'a', judgeModelIds: ['a'] },
        }),
      ]),
    ).toEqual({ judges: [], summary: null });
  });

  it('lists Jev, then each text provider’s judging models, in provider order', () => {
    const plan = planModels([
      setup({ family: 'model', provider: 'openrouter', settings: { judgeModelIds: ['vendor/a'] } }),
      setup({ family: 'decision_model', provider: 'typesafe-jev' }),
      setup({
        family: 'model',
        provider: 'ollama',
        hasKey: false,
        settings: { judgeModelIds: ['llama3.2'], modelId: 'llama3.2' },
      }),
    ]);
    expect(plan.judges.map((j) => [j.id, j.kind])).toEqual([
      ['typesafe-jev', 'jev'],
      ['judge:ollama:llama3.2', 'text'],
      ['judge:openrouter:vendor/a', 'text'],
    ]);
    expect(plan.summary).toEqual({ provider: 'ollama', modelId: 'llama3.2' });
  });

  it('keeps a model that cannot be asked in the panel, saying why', () => {
    const plan = planModels([
      setup({ family: 'decision_model', provider: 'typesafe-jev', hasKey: false }),
      setup({
        family: 'model',
        provider: 'openrouter',
        hasKey: false,
        settings: { judgeModelIds: ['vendor/a'], modelId: 'vendor/a' },
      }),
      setup({ family: 'model', provider: 'vercel_ai_gateway', settings: { judgeModelIds: ['a', 'a'] } }),
    ]);
    expect(plan.judges).toEqual([
      { id: 'typesafe-jev', kind: 'unavailable', provider: 'typesafe-jev', why: 'it has no usable API key' },
      {
        id: 'judge:openrouter:vendor/a',
        kind: 'unavailable',
        provider: 'openrouter',
        why: 'its provider has no usable API key',
      },
      {
        id: 'judge:vercel_ai_gateway',
        kind: 'unavailable',
        provider: 'vercel_ai_gateway',
        why: 'its saved judging models are not valid',
      },
    ]);
    // A provider without its key does not write summaries either.
    expect(plan.summary).toBeNull();
  });
});
