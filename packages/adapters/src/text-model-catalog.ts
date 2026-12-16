import { z } from 'zod';
import type { TextModelOption, TextModelProvider } from '@openkyc/core';
import { readTextWithin, safeFetch, type FetchLike } from './http.ts';
import { ollamaBaseUrl } from './llm.ts';

/**
 * The provider's list of models could not be read, or this server does not read it. The message
 * names the provider, never a key.
 */
export class ModelCatalogUnavailable extends Error {
  readonly reason: 'unreachable' | 'off';

  constructor(message: string, reason: 'unreachable' | 'off' = 'unreachable') {
    super(message);
    this.reason = reason;
  }
}

const MAX_MODELS = 2000;
const TIMEOUT_MS = 8000;
const MAX_BYTES = 8 * 1024 * 1024;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .transform((value) => value.slice(0, max));
const id = z.string().trim().min(1).max(200);
const count = z.number().int().positive().nullish().catch(null);
const price = z.union([z.string(), z.number()]).nullish().catch(null);

const OpenRouterModel = z.object({
  id,
  name: text(120).optional().catch(undefined),
  context_length: count,
  pricing: z.object({ prompt: price, completion: price }).nullish().catch(null),
  supported_parameters: z.array(z.string()).nullish().catch(null),
});

const GatewayModel = z.object({
  id,
  name: text(120).optional().catch(undefined),
  owned_by: text(60).optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  context_window: count,
  pricing: z.object({ input: price, output: price }).nullish().catch(null),
  supported_parameters: z.array(z.string()).nullish().catch(null),
});

const OpenAiModel = z.object({ id, owned_by: text(60).optional().catch(undefined) });

const DataList = z.object({ data: z.array(z.unknown()) });

/** A per-token price as US dollars per million tokens; a router's "-1" or a missing one is none. */
function rate(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1e6 * 1e4) / 1e4 : null;
}

function perMillion(input: unknown, output: unknown): TextModelOption['pricePerMillion'] {
  const read = rate(input);
  const written = rate(output);
  return read === null || written === null ? null : { input: read, output: written };
}

/** Judging asks for an answer in a fixed JSON shape, which these parameters offer. */
const answersInShape = (params: readonly string[] | null | undefined): boolean | null =>
  params ? params.includes('structured_outputs') || params.includes('response_format') : null;

const vendorOf = (modelId: string) => (modelId.includes('/') ? (modelId.split('/')[0] ?? null) : null);

/** OpenRouter prefixes names with the vendor ("Anthropic: Claude Opus 5.5"); the list shows the vendor apart. */
const withoutVendor = (name: string) => name.replace(/^[^:]{1,40}:\s+/, '');

function parseItems<T>(body: unknown, schema: z.ZodType<T>): T[] {
  const list = DataList.safeParse(body);
  if (!list.success) throw new ModelCatalogUnavailable('The list of models was not in the expected form.');
  const items: T[] = [];
  for (const raw of list.data.data) {
    const item = schema.safeParse(raw);
    if (item.success) items.push(item.data);
    if (items.length >= MAX_MODELS) break;
  }
  return items;
}

export function parseOpenRouterModels(body: unknown): TextModelOption[] {
  return parseItems(body, OpenRouterModel).map((m) => ({
    id: m.id,
    name: withoutVendor(m.name ?? m.id),
    vendor: vendorOf(m.id),
    contextWindow: m.context_length ?? null,
    pricePerMillion: perMillion(m.pricing?.prompt, m.pricing?.completion),
    structuredOutput: answersInShape(m.supported_parameters),
  }));
}

export function parseGatewayModels(body: unknown): TextModelOption[] {
  return parseItems(body, GatewayModel)
    .filter((m) => m.type === undefined || m.type === 'language')
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.id,
      vendor: m.owned_by ?? vendorOf(m.id),
      contextWindow: m.context_window ?? null,
      pricePerMillion: perMillion(m.pricing?.input, m.pricing?.output),
      structuredOutput: answersInShape(m.supported_parameters),
    }));
}

export function parseOpenAiCompatibleModels(body: unknown): TextModelOption[] {
  return parseItems(body, OpenAiModel).map((m) => ({
    id: m.id,
    name: m.id,
    vendor: null,
    contextWindow: null,
    pricePerMillion: null,
    structuredOutput: null,
  }));
}

export interface ListTextModelsOptions {
  /** For tests: answers in place of the network. */
  fetchImpl?: FetchLike;
  /** The instance's Ollama, as `OLLAMA_BASE_URL` gives it. */
  ollamaBaseUrl?: string;
}

const NAMES: Record<TextModelProvider, string> = {
  openrouter: 'OpenRouter',
  vercel_ai_gateway: 'Vercel AI Gateway',
  ollama: 'Ollama',
};

/**
 * Reads the JSON a provider's list of models answers with. The hosted catalogues are public and
 * go through the guarded client; Ollama is the operator's own server, reached as model calls reach it.
 */
async function getJson(url: string, provider: TextModelProvider, options: ListTextModelsOptions) {
  const failed = () => new ModelCatalogUnavailable(`${NAMES[provider]} did not send its list of models.`);
  try {
    if (provider !== 'ollama') {
      const res = await safeFetch(url, {
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        headers: { accept: 'application/json' },
        fetchImpl: options.fetchImpl,
      });
      if (!res.ok) throw failed();
      return JSON.parse(res.text) as unknown;
    }
    const fetcher = options.fetchImpl ?? fetch;
    const res = await fetcher(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw failed();
    }
    return JSON.parse(await readTextWithin(res, MAX_BYTES)) as unknown;
  } catch (error) {
    if (error instanceof ModelCatalogUnavailable) throw error;
    throw failed();
  }
}

/** The models a text-model provider offers. None of the requests carries a key or any case data. */
export async function listTextModels(
  provider: TextModelProvider,
  options: ListTextModelsOptions = {},
): Promise<TextModelOption[]> {
  switch (provider) {
    case 'openrouter':
      return parseOpenRouterModels(
        await getJson('https://openrouter.ai/api/v1/models?output_modalities=text', provider, options),
      );
    case 'vercel_ai_gateway':
      return parseGatewayModels(await getJson('https://ai-gateway.vercel.sh/v1/models', provider, options));
    case 'ollama': {
      const base = (options.ollamaBaseUrl ?? ollamaBaseUrl()).replace(/\/+$/, '');
      return parseOpenAiCompatibleModels(await getJson(`${base}/models`, provider, options));
    }
  }
}

/** The lists the server hands the Providers page, read at most once an hour from each provider. */
export interface ModelCatalog {
  list(provider: TextModelProvider): Promise<{ models: TextModelOption[]; fetchedAt: Date }>;
}

const HOSTED_TTL_MS = 60 * 60 * 1000;
// The operator's Ollama changes as they pull models, so its list is read again sooner.
const OLLAMA_TTL_MS = 60 * 1000;
// After a failed read the provider is not asked again for a while, so an outage does not make
// every request wait out another timeout: longer while a saved list stands in, shorter without one.
const RETRY_WITH_SAVED_LIST_MS = 5 * 60 * 1000;
const RETRY_WITHOUT_LIST_MS = 60 * 1000;

type Listing = { models: TextModelOption[]; fetchedAt: Date };

export function createModelCatalog(
  options: ListTextModelsOptions & {
    now?: () => number;
    /** False for an install that reads no hosted provider's list; Ollama's is still read. */
    hosted?: boolean;
  } = {},
): ModelCatalog {
  const now = options.now ?? Date.now;
  const hosted = options.hosted ?? true;
  const kept = new Map<TextModelProvider, Listing>();
  const reading = new Map<TextModelProvider, Promise<Listing>>();
  // After a failure: when to ask the provider again, and the failure to give until then.
  const failed = new Map<TextModelProvider, { retryAt: number; error: ModelCatalogUnavailable }>();
  return {
    list(provider) {
      if (!hosted && provider !== 'ollama') {
        return Promise.reject(
          new ModelCatalogUnavailable(
            `This server does not read ${NAMES[provider]}'s list of models.`,
            'off',
          ),
        );
      }
      const ttl = provider === 'ollama' ? OLLAMA_TTL_MS : HOSTED_TTL_MS;
      const last = kept.get(provider);
      if (last && now() - last.fetchedAt.getTime() < ttl) return Promise.resolve(last);
      const failure = failed.get(provider);
      if (failure && now() < failure.retryAt) {
        return last ? Promise.resolve(last) : Promise.reject(failure.error);
      }
      const pending = reading.get(provider);
      if (pending) return pending;
      const read = listTextModels(provider, options)
        .then((models) => {
          const fresh = { models, fetchedAt: new Date(now()) };
          kept.set(provider, fresh);
          failed.delete(provider);
          return fresh;
        })
        .catch((error: unknown) => {
          const unavailable =
            error instanceof ModelCatalogUnavailable
              ? error
              : new ModelCatalogUnavailable(`${NAMES[provider]} did not send its list of models.`);
          const wait = last ? RETRY_WITH_SAVED_LIST_MS : RETRY_WITHOUT_LIST_MS;
          failed.set(provider, { retryAt: now() + wait, error: unavailable });
          // A list read earlier is better than none while the provider is unreachable.
          if (last) return last;
          throw unavailable;
        })
        .finally(() => reading.delete(provider));
      reading.set(provider, read);
      return read;
    },
  };
}
