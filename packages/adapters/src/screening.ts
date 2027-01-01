import {
  countryCode,
  isHostedOpenSanctions,
  normalizeEntityName,
  OPENSANCTIONS_HOSTED_URL,
  SANCTIONS_CSV_COLUMNS,
  scoreWatchlistCandidate,
} from '@openkyc/core';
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

/** The source refused this account. Asking about the next name will not help. */
export class ScreeningRefusedError extends Error {
  constructor(
    status: number,
    readonly creditsExhausted: boolean,
  ) {
    super(`Screening request refused (HTTP ${status})`);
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
    this.baseUrl = (options.baseUrl ?? OPENSANCTIONS_HOSTED_URL).replace(/\/$/, '');
    this.apiKey = options.apiKey;
    this.dataset = options.dataset ?? 'default';
    this.fetchImpl = options.fetchImpl;
  }

  /**
   * A remote service: a failed lookup throws from screen(), and the case goes to a person. The
   * hosted service refuses every request without a key, so without one nothing is screened.
   */
  async coverage(): Promise<ScreeningCoverage> {
    if (!this.apiKey && isHostedOpenSanctions(this.baseUrl)) {
      return { ready: false, detail: "OpenSanctions' hosted service needs an API key, and none is saved." };
    }
    return {
      ready: true,
      detail: `OpenSanctions dataset "${this.dataset}" at ${new URL(this.baseUrl).host}`,
    };
  }

  private checkAccess(status: number, body: string): void {
    // A rate limit alone says nothing about the balance. Never expose the provider's error body.
    const message = body.slice(0, 2048).replaceAll('_', ' ');
    const creditsExhausted =
      isHostedOpenSanctions(this.baseUrl) &&
      (status === 402 ||
        /\b(?:insufficient|out of|no|not enough) (?:api )?(?:credits|balance)\b/i.test(message) ||
        /\b(?:credits|credit balance) (?:(?:is|are|have) )?(?:exhausted|expired|depleted)\b/i.test(message));
    if (creditsExhausted || [401, 402, 403, 429].includes(status)) {
      throw new ScreeningRefusedError(status, creditsExhausted);
    }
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
    // The Company schema silently ignores nationality. Its country of registration is jurisdiction.
    const countryProperty = query.entityType === 'company' ? 'jurisdiction' : 'nationality';
    const country = countryCode(query.nationality);
    if (country) properties[countryProperty] = [country.toLowerCase()];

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
      // Do not forward the key or a subject's details to a sign-in or payment page.
      maxRedirects: 0,
      fetchImpl: this.fetchImpl,
    });
    // A failed lookup must never read as "no matches": that would clear the name.
    if (!res.ok) {
      this.checkAccess(res.status, res.text);
      throw new Error(`OpenSanctions screening failed with HTTP ${res.status}`);
    }

    const parsed = JSON.parse(res.text) as {
      responses?: {
        q1?: {
          status?: number;
          results?: Array<{
            id: string;
            caption: string;
            score: number;
            datasets?: string[];
            properties?: {
              birthDate?: string[];
              nationality?: string[];
              jurisdiction?: string[];
              topics?: string[];
            };
          }>;
        };
      };
    };

    const response = parsed?.responses?.q1;
    if (response?.status !== 200) {
      this.checkAccess(typeof response?.status === 'number' ? response.status : res.status, res.text);
    }
    if (
      response?.status !== 200 ||
      !Array.isArray(response.results) ||
      response.results.some(
        (result) =>
          !result ||
          typeof result.id !== 'string' ||
          !result.id ||
          typeof result.caption !== 'string' ||
          !result.caption ||
          typeof result.score !== 'number' ||
          !Number.isFinite(result.score) ||
          result.score < 0 ||
          result.score > 1 ||
          !validCountryList(result.properties?.[countryProperty]),
      )
    ) {
      throw new Error('OpenSanctions screening failed: incomplete matching response');
    }
    const results = response.results;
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
          matchedNationality: r.properties?.[countryProperty]?.[0]?.toUpperCase(),
          matchScore: Number(r.score.toFixed(3)),
          riskScore: category === 'sanctions' ? 0.85 : 0.55,
          programs: r.datasets ?? [],
          sourceUrl: `https://www.opensanctions.org/entities/${encodeURIComponent(r.id)}/`,
          raw: r as unknown as Record<string, unknown>,
        };
      });
  }
}

function validCountryList(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'));
}

/** A list file this server cannot read. The message says what to change, for the person importing it. */
export class SanctionsCsvError extends Error {}

export interface ParsedSanctionsList {
  entries: Array<LocalWatchlistEntry & { normalizedName: string }>;
  /** Row numbers, counting the header as row 1, of rows left out for having no id or no name. */
  skippedRows: number[];
}

/**
 * Reads a list exported to CSV, by the column names in its first row, into entries ready to store.
 * An entry's id joins the list's name to the row's id, so two lists can both number their rows from 1.
 */
export function parseOfficialSanctionsCsv(csvText: string, sourceList: string): ParsedSanctionsList {
  // Spreadsheets often start a UTF-8 file with a byte-order mark.
  const text = csvText.replace(/^\uFEFF/, '');
  const [headerRow = [], ...records] = readCsv(text, delimiterOf(text.split(/\r?\n/, 1)[0] ?? ''));
  const header = headerRow.map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(SANCTIONS_CSV_COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<
    (typeof SANCTIONS_CSV_COLUMNS)[number],
    number
  >;
  if (at.id < 0 || at.name < 0) {
    throw new SanctionsCsvError(
      `The first row must name the columns, with at least id and name. Found: ${header.filter(Boolean).join(', ') || 'nothing'}.`,
    );
  }

  // Encoded, the list's name holds no slash, so no name and row id combine into another list's entry id.
  const prefix = `${encodeURIComponent(sourceList)}/`;
  const entries: ParsedSanctionsList['entries'] = [];
  const skippedRows: number[] = [];
  for (const [index, cols] of records.entries()) {
    if (cols.every((c) => c.trim() === '')) continue;
    const cell = (column: keyof typeof at) => (at[column] < 0 ? '' : (cols[at[column]]?.trim() ?? ''));
    const id = cell('id');
    const name = cell('name');
    if (!id || !name) {
      skippedRows.push(index + 2);
      continue;
    }
    const type = cell('type').toLowerCase();
    const birthYear = Number.parseInt(cell('birth_year'), 10);
    entries.push({
      id: prefix + id,
      sourceList,
      category: 'sanctions',
      entityType: type.includes('entity') || type.includes('company') ? 'company' : 'person',
      primaryName: name,
      normalizedName: normalizeEntityName(name),
      aliases: [],
      birthYear: Number.isFinite(birthYear) ? birthYear : undefined,
      nationality: cell('nationality').toUpperCase() || undefined,
      programs: [cell('program') || sourceList],
    });
  }
  return { entries, skippedRows };
}

const DELIMITERS = [',', ';', '\t'] as const;

/** Spreadsheets in many locales save CSV with semicolons, so the header row decides the delimiter. */
function delimiterOf(headerLine: string): string {
  const counts = DELIMITERS.map((d) => headerLine.split(d).length);
  return DELIMITERS[counts.indexOf(Math.max(...counts))] ?? ',';
}

/** Every row's cells. A quoted cell may hold the delimiter, line breaks, and `""` for one quote. */
function readCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
