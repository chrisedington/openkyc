import { normalizeEntityName, scoreWatchlistCandidate } from '@openkyc/core';
import type {
  AdapterDescriptor,
  ScreeningAdapter,
  ScreeningCandidate,
  ScreeningCoverage,
  ScreeningQuery,
} from './contracts.ts';
import { safeFetch } from './http.ts';

export interface LocalWatchlistEntry {
  id: string;
  sourceList: string;
  category: 'sanctions' | 'pep' | 'watchlist';
  entityType: 'person' | 'company';
  primaryName: string;
  aliases: string[];
  birthYear?: number;
  nationality?: string;
  programs: string[];
  sourceUrl?: string;
}

export class LocalSanctionsAdapter implements ScreeningAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'local-sanctions',
    family: 'screening',
    name: 'Local Official Sanctions Index',
    description:
      'Fuzzy screening against the sanctions, PEP and watchlist files a workspace imports, stored in PostgreSQL.',
    costTier: 'free',
    requiresCredentials: false,
  };

  private readonly load: () => Promise<LocalWatchlistEntry[]>;
  private entries: Promise<LocalWatchlistEntry[]> | null = null;

  /**
   * `loader` reads the whole list. An adapter lives for one investigation, which screens the subject
   * and each officer and owner, so the list is read once and shared by every screen.
   */
  constructor(loader: () => Promise<LocalWatchlistEntry[]>) {
    this.load = () => (this.entries ??= loader());
  }

  async coverage(): Promise<ScreeningCoverage> {
    const entries = await this.load();
    if (entries.length === 0) {
      return { ready: false, detail: 'No sanctions list has been imported into the local index.' };
    }
    const lists = [...new Set(entries.map((e) => e.sourceList))].toSorted();
    return { ready: true, detail: `${entries.length} entries from ${lists.join(', ')}` };
  }

  async screen(query: ScreeningQuery): Promise<ScreeningCandidate[]> {
    const threshold = query.minScore ?? 0.78;
    const entries = await this.load();
    const candidates: ScreeningCandidate[] = [];

    for (const entry of entries) {
      if (entry.entityType !== query.entityType) continue;
      const scored = scoreWatchlistCandidate(
        { name: query.name, birthYear: query.birthYear, nationality: query.nationality },
        {
          name: entry.primaryName,
          aliases: entry.aliases,
          birthYear: entry.birthYear,
          nationality: entry.nationality,
        },
      );

      if (scored.score < threshold) continue;

      let riskScore = entry.category === 'sanctions' ? 0.85 : 0.55;
      if (scored.birthYearDelta !== null && scored.birthYearDelta >= 10) {
        riskScore = Math.max(0.25, riskScore - 0.45);
      }
      if (scored.nationalityMatch === false) {
        riskScore = Math.max(0.2, riskScore - 0.15);
      }

      candidates.push({
        id: entry.id,
        listName: entry.sourceList,
        category: entry.category,
        matchedName: entry.primaryName,
        matchedBirthYear: entry.birthYear,
        matchedNationality: entry.nationality,
        matchScore: scored.score,
        riskScore: Number(riskScore.toFixed(3)),
        programs: entry.programs,
        sourceUrl: entry.sourceUrl,
        raw: { entry, scored },
      });
    }

    return candidates.toSorted((a, b) => b.matchScore - a.matchScore).slice(0, 15);
  }
}

export class OpenSanctionsAdapter implements ScreeningAdapter {
  readonly descriptor: AdapterDescriptor = {
    id: 'opensanctions',
    family: 'screening',
    name: 'OpenSanctions / Yente',
    description: 'Global sanctions, PEP, and criminal watchlists via OpenSanctions API or self-hosted yente.',
    costTier: 'low_cost',
    requiresCredentials: false,
  };

  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly dataset: string;
  private readonly fetchImpl?: typeof fetch;

  constructor(
    options: { baseUrl?: string; apiKey?: string; dataset?: string; fetchImpl?: typeof fetch } = {},
  ) {
    this.baseUrl = (options.baseUrl ?? 'https://api.opensanctions.org').replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.dataset = options.dataset ?? 'default';
    this.fetchImpl = options.fetchImpl;
  }

  /** A remote service: a failed lookup throws from screen(), and the case goes to a person. */
  async coverage(): Promise<ScreeningCoverage> {
    return {
      ready: true,
      detail: `OpenSanctions dataset "${this.dataset}" at ${new URL(this.baseUrl).host}`,
    };
  }

  async screen(query: ScreeningQuery): Promise<ScreeningCandidate[]> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `ApiKey ${this.apiKey}`;
    }

    const properties: Record<string, string[]> = { name: [query.name] };
    if (query.birthYear) properties['birthDate'] = [String(query.birthYear)];
    if (query.nationality) properties['nationality'] = [query.nationality];

    const body = JSON.stringify({
      queries: {
        q1: {
          schema: query.entityType === 'person' ? 'Person' : 'Company',
          properties,
        },
      },
    });

    const res = await safeFetch(`${this.baseUrl}/match/${encodeURIComponent(this.dataset)}`, {
      method: 'POST',
      headers,
      body,
      fetchImpl: this.fetchImpl,
    });
    // A failed lookup must never read as "no matches": that would clear the name.
    if (!res.ok) throw new Error(`OpenSanctions screening failed with HTTP ${res.status}`);

    const parsed = JSON.parse(res.text) as {
      responses?: {
        q1?: {
          results?: Array<{
            id: string;
            caption: string;
            score: number;
            datasets?: string[];
            properties?: { birthDate?: string[]; nationality?: string[]; topics?: string[] };
          }>;
        };
      };
    };

    const results = parsed.responses?.q1?.results ?? [];
    const minScore = query.minScore ?? 0.7;

    return results
      .filter((r) => r.score >= minScore)
      .map((r) => {
        const topics = r.properties?.topics ?? [];
        const category: ScreeningCandidate['category'] = topics.includes('sanction')
          ? 'sanctions'
          : topics.includes('role.pep')
            ? 'pep'
            : 'watchlist';
        const dobStr = r.properties?.birthDate?.[0];
        const birthYear = dobStr ? Number.parseInt(dobStr.slice(0, 4), 10) : undefined;
        return {
          id: r.id,
          listName: (r.datasets ?? ['OpenSanctions']).slice(0, 3).join(', '),
          category,
          matchedName: r.caption,
          matchedBirthYear: Number.isFinite(birthYear) ? birthYear : undefined,
          matchedNationality: r.properties?.nationality?.[0]?.toUpperCase(),
          matchScore: Number(r.score.toFixed(3)),
          riskScore: category === 'sanctions' ? 0.85 : 0.55,
          programs: r.datasets ?? [],
          sourceUrl: `https://www.opensanctions.org/entities/${encodeURIComponent(r.id)}/`,
          raw: r as unknown as Record<string, unknown>,
        };
      });
  }
}

/**
 * Parses simplified CSV rows exported from official OFAC SDN / UK OFSI sanctions downloads
 * into normalized LocalWatchlistEntry records ready to persist in PostgreSQL.
 */
export function parseOfficialSanctionsCsv(
  csvText: string,
  sourceList: string,
): Array<LocalWatchlistEntry & { normalizedName: string }> {
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const out: Array<LocalWatchlistEntry & { normalizedName: string }> = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvRow(lines[i] ?? '');
    const id = cols[0]?.trim();
    const name = cols[1]?.trim();
    const typeRaw = (cols[2] ?? 'individual').toLowerCase();
    const program = cols[3]?.trim() ?? sourceList;
    const nationality = cols[4]?.trim() || undefined;
    const birthYearRaw = cols[5]?.trim();
    if (!id || !name) continue;
    const birthYear = birthYearRaw ? Number.parseInt(birthYearRaw, 10) : undefined;

    out.push({
      id: `${sourceList.toLowerCase()}_${id}`,
      sourceList,
      category: 'sanctions',
      entityType: typeRaw.includes('entity') || typeRaw.includes('company') ? 'company' : 'person',
      primaryName: name,
      normalizedName: normalizeEntityName(name),
      aliases: [],
      birthYear: Number.isFinite(birthYear) ? birthYear : undefined,
      nationality: nationality?.toUpperCase(),
      programs: [program],
    });
  }
  return out;
}

function splitCsvRow(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}
