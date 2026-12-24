import type { CatalogEntry, CheckReadiness, ModelPlan } from '@openkyc/core/browser';

/** The id of the page's note that only an admin changes providers, which every switch they cannot use points at. */
export const READ_ONLY_NOTE_ID = 'providers-read-only-note';

export interface SavedProvider {
  family: string;
  provider: string;
  enabled: boolean;
  hasCredentials: boolean;
  /** A key is saved but cannot be read, so it counts as none. Sent to admins only. */
  keyUnreadable?: boolean;
  /** Whether it needs a key to be turned on, from every saved setting, some of which members are not sent. */
  keyNeeded: boolean;
  settings: Record<string, unknown>;
}

export interface ProvidersResponse {
  catalog: CatalogEntry[];
  configured: SavedProvider[];
  models: ModelPlan;
  sanctionsIndexCount: number;
  /** What each check uses, worked out on the server from every saved setting. */
  readiness: CheckReadiness[];
}

/** The body of PUT /api/v1/providers. Settings are replaced whole. */
export interface ProviderSave {
  family: string;
  provider: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  credentials?: { apiKey: string };
}

/** A row of the judging-model list, with a key that stays put while rows around it come and go. */
export interface JudgeRow {
  key: string;
  value: string;
}

/**
 * A key no judge row holds yet. It is read from the rows, not from a counter, so a list that is
 * mounted again with rows it kept never hands out a key twice.
 */
export function freshJudgeKey(rows: readonly JudgeRow[]): string {
  const taken = new Set(rows.map((row) => row.key));
  let n = rows.length + 1;
  while (taken.has(`new-${n}`)) n += 1;
  return `new-${n}`;
}

export const textSetting = (settings: Record<string, unknown> | undefined, key: string): string => {
  const value = settings?.[key];
  return typeof value === 'string' ? value : '';
};

export const listSetting = (settings: Record<string, unknown> | undefined, key: string): string[] => {
  const value = settings?.[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
};
