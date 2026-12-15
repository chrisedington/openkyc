import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { computeAuditHash, verifyAuditChain, type AuditVerification } from '@openkyc/core';
import type { TenantTx } from './client.ts';
import { auditEvents } from './schema-ops.ts';

/*
 * Each case's entries form one hash chain, and entries about the workspace rather than a case form
 * another. Appending locks the chain until the transaction ends, so two writers can never both
 * extend the same entry and fork it; `seq` records the order they went in.
 */

const inChain = (tenantId: string, caseId: string | null) =>
  and(
    eq(auditEvents.tenantId, tenantId),
    caseId ? eq(auditEvents.caseId, caseId) : isNull(auditEvents.caseId),
  );

type AuditRow = typeof auditEvents.$inferSelect;

/** What an entry's hash covers. Appending and verifying both build it here. */
const hashedFields = (row: Omit<AuditRow, 'seq' | 'prevHash' | 'entryHash'>) => ({
  id: row.id,
  tenantId: row.tenantId,
  caseId: row.caseId,
  action: row.action,
  actorKind: row.actorKind,
  actorUserId: row.actorUserId,
  previousState: row.previousState,
  newState: row.newState,
  reason: row.reason,
  metadata: row.metadata,
  createdAt: row.createdAt.toISOString(),
});

export async function appendAuditEvent(
  tx: TenantTx,
  input: {
    tenantId: string;
    caseId?: string | null;
    action: string;
    actorKind: string;
    actorUserId?: string | null;
    previousState?: string | null;
    newState?: string | null;
    reason?: string | null;
    metadata?: Record<string, unknown>;
    now?: Date;
  },
): Promise<{ id: string; entryHash: string }> {
  const caseId = input.caseId ?? null;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`audit:${input.tenantId}:${caseId ?? ''}`}, 0))`,
  );
  const [prev] = await tx
    .select({ entryHash: auditEvents.entryHash })
    .from(auditEvents)
    .where(inChain(input.tenantId, caseId))
    .orderBy(desc(auditEvents.seq))
    .limit(1);

  const entry = {
    id: `aud_${randomUUID()}`,
    tenantId: input.tenantId,
    caseId,
    action: input.action,
    actorKind: input.actorKind,
    actorUserId: input.actorUserId ?? null,
    previousState: input.previousState ?? null,
    newState: input.newState ?? null,
    reason: input.reason ?? null,
    metadata: input.metadata ?? {},
    createdAt: input.now ?? new Date(),
  };
  const prevHash = prev?.entryHash ?? 'GENESIS';
  const entryHash = computeAuditHash(prevHash, hashedFields(entry));
  await tx.insert(auditEvents).values({ ...entry, prevHash, entryHash });
  return { id: entry.id, entryHash };
}

/**
 * Verifies audit rows already read in `seq` order, chain by chain. `brokenAtId` is the first entry
 * that does not follow from the one before it.
 */
export function verifyAuditRows(rows: readonly AuditRow[]): AuditVerification {
  const chains = new Map<string, AuditRow[]>();
  for (const row of rows) {
    const key = row.caseId ?? '';
    const chain = chains.get(key);
    if (chain) chain.push(row);
    else chains.set(key, [row]);
  }

  let checkedCount = 0;
  for (const chain of chains.values()) {
    const result = verifyAuditChain(
      chain.map((row) => ({
        id: row.id,
        prevHash: row.prevHash,
        entryHash: row.entryHash,
        payload: hashedFields(row),
      })),
    );
    checkedCount += result.checkedCount;
    if (!result.valid) {
      return { valid: false, checkedCount, chainCount: chains.size, brokenAtId: result.brokenAtId };
    }
  }
  return { valid: true, checkedCount, chainCount: chains.size };
}

/** Verifies one case's chain, or with no case every chain in the workspace. */
export async function verifyAuditLog(
  tx: TenantTx,
  tenantId: string,
  caseId?: string,
): Promise<AuditVerification> {
  const rows = await tx
    .select()
    .from(auditEvents)
    .where(caseId ? inChain(tenantId, caseId) : eq(auditEvents.tenantId, tenantId))
    .orderBy(asc(auditEvents.seq));
  return verifyAuditRows(rows);
}
