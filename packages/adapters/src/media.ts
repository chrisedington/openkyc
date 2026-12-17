import type { AdapterDescriptor, MediaArticle, MediaSearchAdapter } from './contracts.ts';
import { safeFetch } from './http.ts';

export class GdeltMediaAdapter implements MediaSearchAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'gdelt-media',
    family: 'media',
    name: 'GDELT Global Adverse Media',
    description:
      'Free global news index searching fraud, sanctions, laundering, and enforcement articles. No API key required.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly fetchImpl?: typeof fetch;

  constructor(options: { fetchImpl?: typeof fetch } = {}) {
    this.fetchImpl = options.fetchImpl;
  }

  async search(query: { name: string; jurisdiction?: string; limit?: number }): Promise<MediaArticle[]> {
    const limit = Math.min(20, Math.max(1, query.limit ?? 8));
    const safeName = query.name.replace(/"/g, '').trim();
    if (!safeName) return [];

    const riskTerms = '(fraud OR sanctions OR laundering OR indictment OR fine OR investigation)';
    const q = `"${safeName}" ${riskTerms}`;
    const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=ArtList&maxrecords=${limit}&format=json`;

    const res = await safeFetch(url, {
      headers: { Accept: 'application/json' },
      fetchImpl: this.fetchImpl,
      timeoutMs: 8_000,
    });
    // An outage must not read as "no adverse media".
    if (!res.ok) throw new Error(`GDELT search failed with HTTP ${res.status}`);

    const json = JSON.parse(res.text) as {
      articles?: Array<{
        title?: string;
        url?: string;
        domain?: string;
        seendate?: string;
        language?: string;
      }>;
    };

    if (!Array.isArray(json?.articles)) throw new Error('GDELT search returned no article list.');

    return json.articles
      .filter((a) => Boolean(a.title && a.url))
      .map((a) => ({
        title: String(a.title),
        url: String(a.url),
        domain: String(a.domain ?? ''),
        publishedAt: a.seendate ? String(a.seendate) : undefined,
        language: a.language ? String(a.language) : undefined,
      }));
  }
}

export class FixtureMediaAdapter implements MediaSearchAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'fixture-media',
    family: 'media',
    name: 'Offline Fixture Media Search',
    description: 'Deterministic offline adverse media fixtures for tests and evaluation.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly fixtures: Record<string, MediaArticle[]>;

  constructor(fixtures: Record<string, MediaArticle[]> = {}) {
    this.fixtures = fixtures;
  }

  async search(query: { name: string; limit?: number }): Promise<MediaArticle[]> {
    const hit = this.fixtures[query.name.toLowerCase()] ?? [];
    return hit.slice(0, query.limit ?? 8);
  }
}
