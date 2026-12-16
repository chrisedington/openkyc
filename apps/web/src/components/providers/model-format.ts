import type { TextModelOption, TextModelProvider } from '@openkyc/core/browser';

/** An id in the form each provider takes. */
export const exampleId = (provider: TextModelProvider) =>
  provider === 'ollama' ? 'llama3.2' : 'anthropic/claude-opus-5.5';

/** A context window as people say it: 1M, 400K, 8K. */
export function contextText(tokens: number | null): string | null {
  if (tokens === null) return null;
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M context`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}K context`;
  return `${tokens} context`;
}

/** Whole dollars bare, anything else to the cent, rounding half a cent up. */
function dollars(n: number): string {
  if (n === 0) return '$0';
  if (n < 0.005) return '<$0.01';
  const cents = Math.round(n * 100 + 1e-9);
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** What a million tokens cost to read and to write, or that it is free. */
export function priceText(price: TextModelOption['pricePerMillion']): string | null {
  if (price === null) return null;
  if (price.input === 0 && price.output === 0) return 'Free';
  return `${dollars(price.input)} in · ${dollars(price.output)} out per 1M`;
}

/** A model's context window and price on one line, or nothing when the provider gives neither. */
export function modelDetails(model: TextModelOption): string {
  return [contextText(model.contextWindow), priceText(model.pricePerMillion)].filter(Boolean).join(' · ');
}

/** The listed model a field's value names, so the field can show it by name. */
export function chosenModel(models: readonly TextModelOption[], value: string): TextModelOption | undefined {
  const id = value.trim();
  return id ? models.find((m) => m.id === id) : undefined;
}

/**
 * Whether a row reads its provider's list as soon as its model fields show, so saved models show
 * by name. A provider with a key does; Ollama, which needs none, does once it is on or has models,
 * so an instance without an Ollama server is not told so on every visit.
 */
export function readsListAtOnce(row: {
  requiresKey: boolean;
  enabled: boolean;
  savedModels: number;
}): boolean {
  return row.requiresKey || row.enabled || row.savedModels > 0;
}
