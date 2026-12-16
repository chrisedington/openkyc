import type { TextModelProvider } from './providers.ts';

/** A model a text-model provider offers, as the Providers page lists it. */
export interface TextModelOption {
  id: string;
  name: string;
  /** Who makes it, such as `anthropic`, when the provider says. */
  vendor: string | null;
  /** Tokens it reads at once, when the provider says. */
  contextWindow: number | null;
  /** US dollars per million tokens read and written, when the provider says. */
  pricePerMillion: { input: number; output: number } | null;
  /**
   * Whether it can answer in a fixed JSON shape, which judging and the summary both need. Null
   * when the provider does not say.
   */
  structuredOutput: boolean | null;
}

/** The body of GET /api/v1/providers/:provider/models. */
export interface TextModelList {
  provider: TextModelProvider;
  models: TextModelOption[];
  /** When the server last read the list from the provider. */
  fetchedAt: string;
}

export interface RecommendedModels {
  summary: string;
  judges: readonly string[];
  /** What each model is called, to say what the setup fills in before the list has loaded. */
  names: Readonly<Record<string, string>>;
}

const RECOMMENDED: RecommendedModels = {
  summary: 'anthropic/claude-opus-5.5',
  // Three judges from two vendors, so one vendor's blind spot does not decide alone.
  judges: ['anthropic/claude-opus-5.5', 'openai/gpt-6.3-astra', 'anthropic/claude-sonnet-5.5'],
  names: {
    'anthropic/claude-opus-5.5': 'Claude Opus 5.5',
    'openai/gpt-6.3-astra': 'GPT-6.3 Astra',
    'anthropic/claude-sonnet-5.5': 'Claude Sonnet 5.5',
  },
};

/**
 * The models the Providers page fills in with "Use the recommended setup", in each provider's own
 * ids. Only providers that reach several vendors have one; Ollama runs whatever its server holds.
 */
export const RECOMMENDED_MODELS: Partial<Record<TextModelProvider, RecommendedModels>> = {
  openrouter: RECOMMENDED,
  vercel_ai_gateway: RECOMMENDED,
};

const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\s_:/.-]+/g, ' ')
    .trim();

/**
 * The options that match what was typed, each word anywhere in the id, name or vendor. Those that
 * cannot answer in a fixed shape, which judging and the summary both need, come last.
 */
export function matchingModels(options: readonly TextModelOption[], query: string): TextModelOption[] {
  const words = fold(query).split(' ').filter(Boolean);
  const found = options.filter((option) => {
    const haystack = fold(`${option.id} ${option.name} ${option.vendor ?? ''}`);
    return words.every((word) => haystack.includes(word));
  });
  return found.toSorted(
    (a, b) => Number(a.structuredOutput === false) - Number(b.structuredOutput === false),
  );
}
