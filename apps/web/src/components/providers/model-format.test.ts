import { describe, expect, it } from 'vitest';
import { contextText, priceText } from './model-format.ts';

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
