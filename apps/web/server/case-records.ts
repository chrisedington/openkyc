import { DeviceIpSnapshotSchema, type DeviceIpSnapshot } from '@openkyc/core';
import type { checks, evidence } from '@openkyc/db';

type CheckRow = typeof checks.$inferSelect;
type EvidenceRow = typeof evidence.$inferSelect;

/** Checks as a reviewer reads them: what each found, opened with the tenant's key. */
export const openChecks = (rows: CheckRow[], open: (sealed: string) => Record<string, unknown>) =>
  rows.map(({ encryptedData, ...check }) => ({ ...check, data: encryptedData ? open(encryptedData) : {} }));

/**
 * The device report a reviewer reads: the investigation's, which measured the distances to the
 * document and the address, or the one taken when the applicant submitted, before any run.
 */
export function shownDeviceReport(
  opened: ReadonlyArray<{ kind: string; data: Record<string, unknown> }>,
  submitted: DeviceIpSnapshot | undefined,
): DeviceIpSnapshot | null {
  const investigated = DeviceIpSnapshotSchema.safeParse(
    opened.find((check) => check.kind === 'device_ip')?.data['report'],
  );
  return investigated.success ? investigated.data : (submitted ?? null);
}

/**
 * Evidence as a client sees it in a list. Sealed details are read one item at a time, where each read
 * is recorded, and where a file is stored stays on the server.
 */
export const listedEvidence = (rows: EvidenceRow[]) =>
  rows.map(({ encryptedPayload: _sealed, storageKey, ...item }) => ({
    ...item,
    hasFile: storageKey !== null,
  }));

/**
 * Marks what an investigation before the latest gathered. A case whose checks ran again keeps every
 * run's sources on record, and its page shows the latest run's first (decision 0041).
 */
export const withEarlierRuns = <T extends { metadata: Record<string, unknown> }>(
  items: T[],
  latestRunId: string | undefined,
) =>
  items.map((item) => {
    const runId = item.metadata['runId'];
    return { ...item, earlierRun: typeof runId === 'string' && runId !== latestRunId };
  });
