import type { CatalogEntry, CheckReadiness, ModelPlan } from '@openkyc/core/browser';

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

export const textSetting = (settings: Record<string, unknown> | undefined, key: string): string => {
  const value = settings?.[key];
  return typeof value === 'string' ? value : '';
};

export const listSetting = (settings: Record<string, unknown> | undefined, key: string): string[] => {
  const value = settings?.[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
};
