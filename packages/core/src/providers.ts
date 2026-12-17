import { z } from 'zod';
import {
  isRecordProvider,
  servicesTurnedOn,
  type RecordProvider,
  type RecordService,
} from './record-checks.ts';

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

/** A text setting as the plans read it: trimmed, and undefined when empty. */
export function trimmedSetting(settings: Record<string, unknown>, key: string): string | undefined {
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
            model: trimmedSetting(jev.settings, 'model') ?? 'jev',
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
    const modelId = trimmedSetting(cfg.settings, 'modelId');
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

/** Where OpenSanctions answers when a workspace names no server of its own. It needs an API key. */
export const OPENSANCTIONS_HOSTED_URL = 'https://api.opensanctions.org';

/** Whether OpenSanctions is asked at its hosted service, rather than at a yente server of the workspace's own. */
export function isHostedOpenSanctions(baseUrl: string | undefined): boolean {
  if (!baseUrl) return true;
  return URL.canParse(baseUrl) && new URL(baseUrl).host === new URL(OPENSANCTIONS_HOSTED_URL).host;
}

/** Whether OpenSanctions screens a workspace's names. Once it is on, the workspace's own lists are not used. */
export const screensWithOpenSanctions = (
  configs: readonly Pick<ProviderSetup, 'family' | 'provider' | 'enabled'>[],
): boolean => configs.some((c) => c.enabled && c.family === 'screening' && c.provider === 'opensanctions');

/** The company registers OpenKYC can look a business up in. */
export const REGISTRY_PROVIDERS = ['uk-companies-house', 'gleif', 'france-annuaire', 'eu-vies-vat'] as const;
export type RegistryProvider = (typeof REGISTRY_PROVIDERS)[number];
const isRegistryProvider = (provider: string): provider is RegistryProvider =>
  (REGISTRY_PROVIDERS as readonly string[]).includes(provider);
/** Registers that answer without a key. */
const KEYLESS_REGISTRIES: ReadonlySet<RegistryProvider> = new Set([
  'gleif',
  'france-annuaire',
  'eu-vies-vat',
]);

/** What screens a workspace's names: its own lists, or OpenSanctions in their place. */
export type ScreeningSource =
  | { kind: 'lists' }
  | {
      kind: 'opensanctions';
      /** A yente server of the workspace's own, or undefined for the hosted service. */
      baseUrl: string | undefined;
      hosted: boolean;
      hasKey: boolean;
    };

/** Where a workspace's checks get their data, as the investigation builds its adapters. */
export interface SourcePlan {
  /** The registers asked, in saved order. `fixture` is development's invented records. */
  registries: Array<RegistryProvider | 'fixture'>;
  /** Registers turned on that are left out, because they cannot be asked without a key. */
  registriesWithoutKey: RegistryProvider[];
  screening: ScreeningSource;
  /** Null: no news source, so a policy that asks for a news search sends the case to a person. */
  media: 'gdelt-media' | 'fixture' | null;
  /** The record providers asked, each with the checks turned on. Only those with a key and a check. */
  records: Array<{ provider: RecordProvider; services: RecordService[] }>;
  /** Record providers turned on that are left out: no key, or no check turned on. */
  recordsNotReady: Array<{ provider: RecordProvider; why: 'no_key' | 'no_checks' }>;
  /** The same kind of record in one country, checked by more than one provider: each bills for it. */
  recordOverlaps: Array<{ country: string; kind: RecordService['kind']; providers: RecordProvider[] }>;
}

/**
 * Chooses each check's data source from a workspace's saved providers. The investigation builds
 * its adapters from this and the setup checklist reads it, so the two cannot disagree.
 *
 * `fixtures` is development's stand-in data, used for registers and news alongside or in place
 * of real ones. Never in production.
 */
export function planSources(configs: readonly ProviderSetup[], options: { fixtures: boolean }): SourcePlan {
  const on = configs.filter((c) => c.enabled);
  const registries: SourcePlan['registries'] = [];
  const registriesWithoutKey: RegistryProvider[] = [];
  for (const cfg of on.filter((c) => c.family === 'registry')) {
    const { provider } = cfg;
    if (!isRegistryProvider(provider)) continue;
    if (cfg.hasKey || KEYLESS_REGISTRIES.has(provider)) registries.push(provider);
    else registriesWithoutKey.push(provider);
  }
  if (options.fixtures) registries.push('fixture');

  const openSanctions = on.find((c) => c.family === 'screening' && c.provider === 'opensanctions');
  const baseUrl = openSanctions ? trimmedSetting(openSanctions.settings, 'baseUrl') : undefined;
  const screening: ScreeningSource = openSanctions
    ? { kind: 'opensanctions', baseUrl, hosted: isHostedOpenSanctions(baseUrl), hasKey: openSanctions.hasKey }
    : { kind: 'lists' };

  const gdelt = on.some((c) => c.family === 'media' && c.provider === 'gdelt-media');
  const media = gdelt ? 'gdelt-media' : options.fixtures ? 'fixture' : null;

  const records: SourcePlan['records'] = [];
  const recordsNotReady: SourcePlan['recordsNotReady'] = [];
  for (const cfg of on.filter((c) => c.family === 'identity_records')) {
    const { provider } = cfg;
    if (!isRecordProvider(provider)) continue;
    const services = servicesTurnedOn(provider, cfg.settings);
    if (!cfg.hasKey) recordsNotReady.push({ provider, why: 'no_key' });
    else if (services.length === 0) recordsNotReady.push({ provider, why: 'no_checks' });
    else records.push({ provider, services });
  }
  const byRecord = new Map<string, Set<RecordProvider>>();
  for (const { provider, services } of records) {
    for (const s of services) {
      const key = `${s.country}:${s.kind}`;
      byRecord.set(key, (byRecord.get(key) ?? new Set()).add(provider));
    }
  }
  const recordOverlaps = [...byRecord]
    .filter(([, providers]) => providers.size > 1)
    .map(([key, providers]) => {
      const [country = '', kind] = key.split(':') as [string, RecordService['kind']];
      return { country, kind, providers: [...providers] };
    });
  return { registries, registriesWithoutKey, screening, media, records, recordsNotReady, recordOverlaps };
}
