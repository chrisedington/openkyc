import { describe, expect, it } from 'vitest';
import type { TextModelOption } from '@openkyc/core/browser';
import { chosenModel, contextText, modelDetails, priceText, readsListAtOnce } from './model-format.ts';

describe('how a model is described in the list', () => {
  it('gives the context window in round figures', () => {
    expect(contextText(1_000_000)).toBe('1M context');
    expect(contextText(1_048_576)).toBe('1M context');
    expect(contextText(400_000)).toBe('400K context');
    expect(contextText(512)).toBe('512 context');
    expect(contextText(null)).toBeNull();
  });

  it('gives the price per million tokens, and says when it is free', () => {
    expect(priceText({ input: 4, output: 20 })).toBe('$4 in · $20 out per 1M');
    expect(priceText({ input: 0.075, output: 0.3 })).toBe('$0.08 in · $0.30 out per 1M');
    expect(priceText({ input: 2.5, output: 15 })).toBe('$2.50 in · $15 out per 1M');
    expect(priceText({ input: 0.001, output: 0 })).toBe('<$0.01 in · $0 out per 1M');
    expect(priceText({ input: 0, output: 0 })).toBe('Free');
    expect(priceText(null)).toBeNull();
  });
});

const opus: TextModelOption = {
  id: 'anthropic/claude-opus-5.5',
  name: 'Claude Opus 5.5',
  vendor: 'anthropic',
  contextWindow: 1_000_000,
  pricePerMillion: { input: 4, output: 20 },
  structuredOutput: true,
};

describe('a chosen model', () => {
  it('is the listed model the field names, typed with or without spaces around it', () => {
    expect(chosenModel([opus], 'anthropic/claude-opus-5.5')).toBe(opus);
    expect(chosenModel([opus], ' anthropic/claude-opus-5.5 ')).toBe(opus);
    expect(chosenModel([opus], 'anthropic/claude-opus')).toBeUndefined();
    expect(chosenModel([opus], '')).toBeUndefined();
  });

  it('is described by its context window and price, as far as the provider gives them', () => {
    expect(modelDetails(opus)).toBe('1M context · $4 in · $20 out per 1M');
    expect(modelDetails({ ...opus, pricePerMillion: null })).toBe('1M context');
    expect(modelDetails({ ...opus, contextWindow: null, pricePerMillion: null })).toBe('');
  });
});

describe('when a row reads its list', () => {
  it('reads it at once with a key, and for Ollama once it is on or has models', () => {
    expect(readsListAtOnce({ requiresKey: true, enabled: false, savedModels: 0 })).toBe(true);
    expect(readsListAtOnce({ requiresKey: false, enabled: false, savedModels: 0 })).toBe(false);
    expect(readsListAtOnce({ requiresKey: false, enabled: true, savedModels: 0 })).toBe(true);
    expect(readsListAtOnce({ requiresKey: false, enabled: false, savedModels: 2 })).toBe(true);
  });
});
