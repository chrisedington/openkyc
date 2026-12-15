import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { hashSecret } from '@openkyc/core';
import { cases, evidence, getOrCreateTenantDek, type DbRuntime, type TenantTx } from '@openkyc/db';
import type { ServerConfig } from './config.ts';

export type ApplicantCase = typeof cases.$inferSelect;

/** The case a hosted-flow link belongs to, found by the hash of its token. */
export async function resolveApplicantCase(
  runtime: DbRuntime,
  rawToken: string,
): Promise<ApplicantCase | null> {
  const [caseRow] = await runtime.db
    .select()
    .from(cases)
    .where(eq(cases.applicantTokenHash, hashSecret(rawToken)))
    .limit(1);
  return caseRow ?? null;
}

/**
 * Encrypts a file with the tenant's key, stores it, and records it as evidence on the case. The
 * metadata is written by server code only; nothing the applicant sent besides the file goes in.
 */
export async function storeApplicantEvidence(
  runtime: DbRuntime,
  config: Pick<ServerConfig, 'storage'>,
  tx: TenantTx,
  found: ApplicantCase,
  file: { kind: string; title: string; bytes: Buffer; mimeType: string; sha256: string },
  details: {
    /** Not personal: kept in the clear so the pipeline can find uploads by slot. */
    metadata: Record<string, unknown>;
    /** Personal, such as what was read from the photo: sealed. */
    payload?: unknown;
  },
): Promise<string> {
  const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
  const id = `ev_${randomUUID().slice(0, 12)}`;
  const storageKey = `${found.tenantId}/${found.id}/${id}.enc`;
  await config.storage.putObject(
    storageKey,
    runtime.crypto.encryptBytes(dek, found.tenantId, file.bytes),
    'application/octet-stream',
  );
  // Serialise citation numbers per case: the unique index would reject a concurrent duplicate.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${found.id}))`);
  const [next] = await tx
    .select({ n: sql<number>`coalesce(max(${evidence.citationNumber}), 0) + 1` })
    .from(evidence)
    .where(and(eq(evidence.caseId, found.id), eq(evidence.tenantId, found.tenantId)));
  await tx.insert(evidence).values({
    id,
    tenantId: found.tenantId,
    caseId: found.id,
    citationNumber: Number(next?.n ?? 1),
    kind: file.kind,
    title: file.title,
    source: 'Captured by the applicant',
    mimeType: file.mimeType,
    storageKey,
    sha256: file.sha256,
    metadata: details.metadata,
    encryptedPayload:
      details.payload === undefined ? null : runtime.crypto.encryptJson(dek, found.tenantId, details.payload),
    expiresAt: new Date(Date.now() + found.policySnapshot.retention.documentImagesDays * 86_400_000),
  });
  return id;
}
