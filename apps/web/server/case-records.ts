import type { checks, evidence } from '@openkyc/db';

type CheckRow = typeof checks.$inferSelect;
type EvidenceRow = typeof evidence.$inferSelect;

/** Checks as a reviewer reads them: what each found, opened with the tenant's key. */
export const openChecks = (rows: CheckRow[], open: (sealed: string) => Record<string, unknown>) =>
  rows.map(({ encryptedData, ...check }) => ({ ...check, data: encryptedData ? open(encryptedData) : {} }));

/**
 * Evidence as a client sees it in a list. Sealed details are read one item at a time, where each read
 * is recorded, and where a file is stored stays on the server.
 */
export const listedEvidence = (rows: EvidenceRow[]) =>
  rows.map(({ encryptedPayload: _sealed, storageKey, ...item }) => ({
    ...item,
    hasFile: storageKey !== null,
  }));
