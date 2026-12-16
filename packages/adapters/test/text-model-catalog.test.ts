import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createModelCatalog, listTextModels, ModelCatalogUnavailable, type FetchLike } from '../src/index.ts';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/model-lists/${name}.json`, import.meta.url), 'utf8');

/** Answers each request with a fixture, and remembers what was asked and with which headers. */
function provider(body: string, status = 200) {
  const asked: Array<{ url: string; headers: Headers }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    asked.push({ url, headers: new Headers(init.headers) });
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  };
  return { asked, fetchImpl };
}

describe('the models a provider offers', () => {
  it('reads OpenRouter’s list: prices per million tokens, and which models can judge', async () => {
    const { asked, fetchImpl } = provider(fixture('openrouter'));
    const models = await listTextModels('openrouter', { fetchImpl });
    expect(asked.map((a) => a.url)).toEqual(['https://openrouter.ai/api/v1/models?output_modalities=text']);
    expect(asked[0]?.headers.get('authorization')).toBeNull();
    expect(models.map((m) => m.id)).toEqual([
      'anthropic/claude-opus-5.5',
      'openai/gpt-6.3-astra',
      'openrouter/auto',
      'example/no-parameters',
    ]);
    expect(models[0]).toEqual({
      id: 'anthropic/claude-opus-5.5',
      name: 'Claude Opus 5.5',
      vendor: 'anthropic',
      contextWindow: 1_000_000,
      pricePerMillion: { input: 4, output: 20 },
      structuredOutput: true,
    });
    // A router's price is not a price, and a model that lists no parameters may or may not judge.
    expect(models[2]).toMatchObject({ pricePerMillion: null, structuredOutput: false });
    expect(models[3]).toMatchObject({ pricePerMillion: { input: 0, output: 0 }, structuredOutput: null });
  });

  it('reads Vercel AI Gateway’s list, keeping only language models', async () => {
    const { fetchImpl } = provider(fixture('vercel-ai-gateway'));
    const models = await listTextModels('vercel_ai_gateway', { fetchImpl });
    expect(models.map((m) => m.id)).toEqual(['anthropic/claude-sonnet-5.5', 'example/plain-text']);
    expect(models[0]).toEqual({
      id: 'anthropic/claude-sonnet-5.5',
      name: 'Claude Sonnet 5.5',
      vendor: 'anthropic',
      contextWindow: 1_000_000,
      pricePerMillion: { input: 3, output: 15 },
      structuredOutput: true,
    });
    expect(models[1]).toMatchObject({ pricePerMillion: null, structuredOutput: null });
  });

  it('reads the instance’s Ollama at its OpenAI-compatible address', async () => {
    const { asked, fetchImpl } = provider(fixture('ollama'));
    const models = await listTextModels('ollama', { fetchImpl, ollamaBaseUrl: 'http://ollama:11434/v1/' });
    expect(asked.map((a) => a.url)).toEqual(['http://ollama:11434/v1/models']);
    expect(models.map((m) => m.id)).toEqual(['llama3.2:latest', 'qwen3:8b']);
  });

  it('says which provider failed, and nothing it answered', async () => {
    const refused = provider('{"error":"secret detail"}', 503);
    const error = await listTextModels('openrouter', { fetchImpl: refused.fetchImpl }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ModelCatalogUnavailable);
    expect((error as Error).message).toBe('OpenRouter did not send its list of models.');
    const garbled = provider('<html>not json</html>');
    await expect(listTextModels('ollama', { fetchImpl: garbled.fetchImpl })).rejects.toThrow(
      'Ollama did not send its list of models.',
    );
    const wrongShape = provider('{"models":[]}');
    await expect(listTextModels('vercel_ai_gateway', { fetchImpl: wrongShape.fetchImpl })).rejects.toThrow(
      ModelCatalogUnavailable,
    );
  });
});

describe('the server’s copy of each list', () => {
  it('reads a hosted list once an hour, and keeps the last one while the provider is down', async () => {
    let clock = 0;
    let up = true;
    let reads = 0;
    const fetchImpl: FetchLike = async () => {
      reads++;
      return up ? new Response(fixture('openrouter')) : new Response('', { status: 502 });
    };
    const catalog = createModelCatalog({ fetchImpl, now: () => clock });
    const [a, b] = await Promise.all([catalog.list('openrouter'), catalog.list('openrouter')]);
    expect(reads).toBe(1);
    expect(a).toBe(b);
    clock = 59 * 60 * 1000;
    await catalog.list('openrouter');
    expect(reads).toBe(1);
    clock = 61 * 60 * 1000;
    up = false;
    const kept = await catalog.list('openrouter');
    expect(reads).toBe(2);
    expect(kept.models).toHaveLength(4);
  });

  it('serves the saved list without asking a provider that is down for five minutes', async () => {
    let clock = 0;
    let up = true;
    let reads = 0;
    const fetchImpl: FetchLike = async () => {
      reads++;
      return up ? new Response(fixture('openrouter')) : new Response('', { status: 502 });
    };
    const catalog = createModelCatalog({ fetchImpl, now: () => clock });
    const first = await catalog.list('openrouter');
    up = false;
    clock = 61 * 60 * 1000;
    expect(await catalog.list('openrouter')).toBe(first);
    expect(reads).toBe(2);
    // Within the five minutes the saved list answers at once, and the provider is not asked.
    clock += 4 * 60 * 1000;
    expect(await catalog.list('openrouter')).toBe(first);
    expect(reads).toBe(2);
    // After them it is asked again, and a fresh list replaces the saved one.
    clock += 2 * 60 * 1000;
    up = true;
    const fresh = await catalog.list('openrouter');
    expect(reads).toBe(3);
    expect(fresh).not.toBe(first);
  });

  it('fails at once for a minute when a provider is down and no list is saved', async () => {
    let clock = 0;
    let up = false;
    let reads = 0;
    const fetchImpl: FetchLike = async () => {
      reads++;
      return up ? new Response(fixture('openrouter')) : new Response('', { status: 502 });
    };
    const catalog = createModelCatalog({ fetchImpl, now: () => clock });
    await expect(catalog.list('openrouter')).rejects.toThrow('OpenRouter did not send its list of models.');
    expect(reads).toBe(1);
    clock = 50 * 1000;
    await expect(catalog.list('openrouter')).rejects.toThrow(ModelCatalogUnavailable);
    expect(reads).toBe(1);
    clock = 61 * 1000;
    up = true;
    expect((await catalog.list('openrouter')).models).toHaveLength(4);
    expect(reads).toBe(2);
  });

  it('stops reading an Ollama answer as soon as it passes the size limit', async () => {
    let pulls = 0;
    let cancelled = false;
    const megabyte = new Uint8Array(1024 * 1024).fill(32);
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(megabyte);
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl: FetchLike = async () => new Response(endless);
    await expect(
      listTextModels('ollama', { fetchImpl, ollamaBaseUrl: 'http://ollama:11434/v1' }),
    ).rejects.toThrow('Ollama did not send its list of models.');
    expect(cancelled).toBe(true);
    // The limit is 8 MB: the read stops on the ninth megabyte, not at the end of the answer.
    expect(pulls).toBeLessThanOrEqual(11);
  });

  it('reads no hosted list when the server is told not to, and still reads Ollama’s', async () => {
    let reads = 0;
    const fetchImpl: FetchLike = async () => {
      reads++;
      return new Response(fixture('ollama'));
    };
    const catalog = createModelCatalog({ fetchImpl, hosted: false, ollamaBaseUrl: 'http://ollama:11434/v1' });
    for (const provider of ['openrouter', 'vercel_ai_gateway'] as const) {
      const error = await catalog.list(provider).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ModelCatalogUnavailable);
      expect((error as ModelCatalogUnavailable).reason).toBe('off');
    }
    expect(reads).toBe(0);
    expect((await catalog.list('ollama')).models).toHaveLength(2);
  });

  it('reads Ollama’s list again after a minute, as the operator pulls models', async () => {
    let clock = 0;
    let reads = 0;
    const fetchImpl: FetchLike = async () => {
      reads++;
      return new Response(fixture('ollama'));
    };
    const catalog = createModelCatalog({
      fetchImpl,
      now: () => clock,
      ollamaBaseUrl: 'http://ollama:11434/v1',
    });
    await catalog.list('ollama');
    clock = 61 * 1000;
    await catalog.list('ollama');
    expect(reads).toBe(2);
  });
});
