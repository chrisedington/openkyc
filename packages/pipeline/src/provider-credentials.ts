import type { DbRuntime } from '@openkyc/db';

/** A saved provider, as far as reading its credentials needs. */
export interface StoredProvider {
  family: string;
  provider: string;
  encryptedCredentials: string | null;
}

/**
 * A provider's saved credentials: empty when none are saved, null when some are saved but cannot
 * be read: a damaged value, or one encrypted under a workspace key since replaced, as after a
 * partial restore.
 * An unreadable key counts as none, so the checks that need it go to a person, and it is logged
 * by IDs so an operator can see why. The Providers page and the investigation both read keys
 * here, so the page says a key is missing exactly when the investigation finds none.
 */
export function readCredentials(
  crypto: DbRuntime['crypto'],
  dek: Buffer,
  tenantId: string,
  row: StoredProvider,
): Record<string, string> | null {
  if (!row.encryptedCredentials) return {};
  try {
    return crypto.decryptJson<Record<string, string>>(dek, tenantId, row.encryptedCredentials);
  } catch {
    console.error(
      JSON.stringify({
        event: 'provider.credentials_unreadable',
        tenantId,
        family: row.family,
        provider: row.provider,
      }),
    );
    return null;
  }
}

/**
 * The API key in a provider's credentials, if there is a usable one. The investigation asks a
 * provider only with this, and the Providers page counts a key only by it, so both agree.
 */
export function apiKeyOf(credentials: Record<string, string> | null): string | undefined {
  const key = credentials?.['apiKey']?.trim();
  return key || undefined;
}
