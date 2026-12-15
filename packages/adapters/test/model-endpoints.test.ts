import { afterEach, describe, expect, it, vi } from 'vitest';
import { ollamaBaseUrl, TypeSafeJevAdapter } from '../src/index.ts';

// Where model requests go, and with whose key. A workspace's case data goes to the hosted
// providers with the workspace's own key, or to the instance's Ollama, and nowhere else.

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the instance’s Ollama', () => {
  it('is OLLAMA_BASE_URL, and the local default when that is blank, as compose passes it', () => {
    expect(ollamaBaseUrl({ OLLAMA_BASE_URL: ' http://ollama:11434/v1 ' })).toBe('http://ollama:11434/v1');
    expect(ollamaBaseUrl({ OLLAMA_BASE_URL: '' })).toBe('http://127.0.0.1:11434/v1');
    expect(ollamaBaseUrl({})).toBe('http://127.0.0.1:11434/v1');
  });
});

describe('Jev', () => {
  it('sends the workspace’s key, never the instance’s TYPESAFE_API_KEY', async () => {
    vi.stubEnv('TYPESAFE_API_KEY', 'instance-key');
    const sent: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      sent.push(new Headers(init?.headers).get('authorization') ?? '');
      return new Response('{}', { status: 500 });
    };

    for (const apiKey of ['workspace-key', '']) {
      const jev = new TypeSafeJevAdapter({ apiKey, fetch: fetchImpl });
      await jev
        .judgeScreeningMatch({
          subjectName: 'Invented Person',
          matchedName: 'Invented Person',
          listName: 'Fixture list',
          programs: [],
        })
        .catch(() => undefined);
    }

    expect(sent.length).toBeGreaterThan(0);
    expect(sent.some((h) => h.includes('workspace-key'))).toBe(true);
    expect(sent.some((h) => h.includes('instance-key'))).toBe(false);
  });
});
