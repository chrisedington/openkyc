import { describe, expect, it } from 'vitest';
import { MAX_JUDGE_MODELS, matchingModels, RECOMMENDED_MODELS, type TextModelOption } from '../src/index.ts';

const model = (id: string, name: string, structuredOutput: boolean | null): TextModelOption => ({
  id,
  name,
  vendor: id.split('/')[0] ?? null,
  contextWindow: null,
  pricePerMillion: null,
  structuredOutput,
});

const options = [
  model('example/plain-chat', 'Plain Chat', false),
  model('anthropic/claude-opus-5.5', 'Claude Opus 5.5', true),
  model('openai/gpt-6.3-astra', 'GPT-6.3 Astra', true),
  model('anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5', null),
];

describe('finding a model in a provider’s list', () => {
  it('matches every typed word anywhere in the id, name or vendor', () => {
    expect(matchingModels(options, 'opus').map((m) => m.id)).toEqual(['anthropic/claude-opus-5.5']);
    expect(matchingModels(options, 'anthropic 5.5').map((m) => m.id)).toEqual([
      'anthropic/claude-opus-5.5',
      'anthropic/claude-sonnet-5.5',
    ]);
    expect(matchingModels(options, 'gpt 6.3').map((m) => m.id)).toEqual(['openai/gpt-6.3-astra']);
    expect(matchingModels(options, '')).toHaveLength(4);
    expect(matchingModels(options, 'nothing like it')).toEqual([]);
  });

  it('puts the models that cannot answer in a fixed shape last, and keeps the rest in order', () => {
    expect(matchingModels(options, '').map((m) => m.id)).toEqual([
      'anthropic/claude-opus-5.5',
      'openai/gpt-6.3-astra',
      'anthropic/claude-sonnet-5.5',
      'example/plain-chat',
    ]);
  });
});

describe('the recommended setup', () => {
  it('fits the judging limit, lists each judge once, and judges with more than one vendor', () => {
    for (const preset of Object.values(RECOMMENDED_MODELS)) {
      expect(preset.judges.length).toBeLessThanOrEqual(MAX_JUDGE_MODELS);
      expect(new Set(preset.judges).size).toBe(preset.judges.length);
      expect(new Set(preset.judges.map((j) => j.split('/')[0])).size).toBeGreaterThan(1);
      for (const id of [preset.summary, ...preset.judges]) expect(preset.names[id]).toBeTruthy();
    }
    expect(Object.keys(RECOMMENDED_MODELS).toSorted()).toEqual(['openrouter', 'vercel_ai_gateway']);
  });
});
