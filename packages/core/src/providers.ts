import { z } from 'zod';

/** A text-model provider can also answer the decision-model questions, with up to this many of its models. */
export const MAX_JUDGE_MODELS = 3;

/**
 * The models, by the provider's own ids, that a text-model provider asks for the decision-model
 * judgments. Empty means the provider only writes summaries. Stored in the provider's settings.
 */
export const JudgeModelIdsSchema = z
  .array(z.string().trim().min(1, 'Enter a model id.').max(200, 'At most 200 characters.'))
  .max(MAX_JUDGE_MODELS, `At most ${MAX_JUDGE_MODELS} models.`)
  .refine((ids) => new Set(ids).size === ids.length, 'List each model once.');

/** The providers that reach text models. They write summaries and, given judging models, judge. */
export const TEXT_MODEL_PROVIDERS = ['openrouter', 'vercel_ai_gateway', 'ollama'] as const;
export type TextModelProvider = (typeof TEXT_MODEL_PROVIDERS)[number];
export const isTextModelProvider = (provider: string): provider is TextModelProvider =>
  (TEXT_MODEL_PROVIDERS as readonly string[]).includes(provider);

/**
 * Everything a workspace sets on a text-model provider. Where requests go is not among it: the
 * hosted providers have fixed addresses, and Ollama is the instance's own server at
 * `OLLAMA_BASE_URL`, so a workspace cannot send case data to an address of its choosing.
 */
export const TextModelSettingsSchema = z.strictObject(
  {
    modelId: z.string().trim().min(1).max(200, 'At most 200 characters.').optional(),
    judgeModelIds: JudgeModelIdsSchema.optional(),
  },
  { error: 'A text model takes only a summary model and judging models.' },
);

/** Whether a provider can be asked without an API key. Ollama is the instance's own server. */
export const needsApiKey = (provider: string): boolean => provider !== 'ollama';

/** A saved provider, as far as choosing models needs to know. */
export interface ProviderSetup {
  family: string;
  provider: string;
  enabled: boolean;
  /** A key is saved, or the provider needs none. */
  hasKey: boolean;
  settings: Record<string, unknown>;
}

/** One member of the panel that makes the decision-model judgments. */
export type PlannedJudge =
  | { id: string; kind: 'jev'; provider: string; model: string }
  | { id: string; kind: 'text'; provider: TextModelProvider; modelId: string }
  /** Set to judge but cannot be asked; it fails every question, so its checks go to a person. */
  | { id: string; kind: 'unavailable'; provider: string; why: string };

/** Who judges a workspace's cases and who writes its reviewer summaries. */
export interface ModelPlan {
  /** Empty: the built-in rules judge. Two or more: they judge together, the most cautious answer counting. */
  judges: PlannedJudge[];
  /** Null: the built-in summary. */
  summary: { provider: TextModelProvider; modelId: string } | null;
}

function textSetting(settings: Record<string, unknown>, key: string): string | undefined {
  const value = settings[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Chooses the models from a workspace's saved providers. The investigation builds its adapters
 * from this and the Providers page shows it, so what the page says is what runs.
 *
 * Jev judges when on. Each text-model provider that is on adds its judging models. A model set to
 * judge that cannot be asked (no usable key, or a saved list that no longer parses) stays in the
 * panel as unavailable rather than being left out. The first usable text-model provider with a
 * summary model, in provider order, writes the summaries.
 */
export function planModels(configs: readonly ProviderSetup[]): ModelPlan {
  const on = configs.filter((c) => c.enabled);
  const judges: PlannedJudge[] = [];
  const jev = on.find((c) => c.family === 'decision_model' && c.provider === 'typesafe-jev');
  if (jev) {
    judges.push(
      jev.hasKey
        ? {
            id: 'typesafe-jev',
            kind: 'jev',
            provider: jev.provider,
            model: textSetting(jev.settings, 'model') ?? 'jev',
          }
        : {
            id: 'typesafe-jev',
            kind: 'unavailable',
            provider: jev.provider,
            why: 'it has no usable API key',
          },
    );
  }

  let summary: ModelPlan['summary'] = null;
  const textProviders = on
    .filter((c) => c.family === 'model')
    .toSorted((a, b) => a.provider.localeCompare(b.provider));
  for (const cfg of textProviders) {
    const { provider } = cfg;
    if (!isTextModelProvider(provider)) continue;
    const usable = !needsApiKey(provider) || cfg.hasKey;
    const modelId = textSetting(cfg.settings, 'modelId');
    if (!summary && modelId && usable) summary = { provider, modelId };

    const listed = cfg.settings['judgeModelIds'];
    const parsed = listed === undefined ? null : JudgeModelIdsSchema.safeParse(listed);
    if (parsed && !parsed.success) {
      judges.push({
        id: `judge:${provider}`,
        kind: 'unavailable',
        provider,
        why: 'its saved judging models are not valid',
      });
      continue;
    }
    for (const id of parsed?.data ?? []) {
      judges.push(
        usable
          ? { id: `judge:${provider}:${id}`, kind: 'text', provider, modelId: id }
          : {
              id: `judge:${provider}:${id}`,
              kind: 'unavailable',
              provider,
              why: 'its provider has no usable API key',
            },
      );
    }
  }
  return { judges, summary };
}
