import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { hashSecret } from '@openkyc/core';
import { cases, evidence, getOrCreateTenantDek, type DbRuntime, type TenantTx } from '@openkyc/db';
import type { ServerConfig } from './config.ts';

export type ApplicantCase = typeof cases.$inferSelect;

/**
 * How many times an applicant may send one document. Every retake is stored, so this bounds what a
 * case can hold. Counted per document, so retaking one never uses up another.
 */
export const MAX_UPLOADS_PER_SLOT = 8;

export class ApplicantDocumentLimitError extends Error {
  constructor() {
    super('This document has been sent as many times as a case allows.');
    this.name = 'ApplicantDocumentLimitError';
  }
}

export class ApplicantWriteClosedError extends Error {
  constructor() {
    super('This verification is no longer taking anything from you.');
    this.name = 'ApplicantWriteClosedError';
  }
}

/** Hold the case row while an applicant write commits, so submission cannot pass it mid-write. */
export async function requireApplicantWrite(tx: TenantTx, found: ApplicantCase): Promise<void> {
  const [current] = await tx
    .select({ state: cases.state, consentedAt: cases.applicantConsentedAt })
    .from(cases)
    .where(and(eq(cases.id, found.id), eq(cases.tenantId, found.tenantId)))
    .for('update');
  if (current?.state !== 'awaiting_applicant' || !current.consentedAt) throw new ApplicantWriteClosedError();
}

export async function applicantUploadLimitReached(
  tx: TenantTx,
  found: ApplicantCase,
  slot: string,
): Promise<boolean> {
  const [count] = await tx
    .select({ n: sql<number>`count(*)` })
    .from(evidence)
    .where(
      and(
        eq(evidence.caseId, found.id),
        eq(evidence.tenantId, found.tenantId),
        sql`${evidence.metadata}->>'slot' = ${slot}`,
      ),
    );
  return Number(count?.n ?? 0) >= MAX_UPLOADS_PER_SLOT;
}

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
  await requireApplicantWrite(tx, found);
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${found.id}))`);
  const slot = details.metadata['slot'];
  if (typeof slot === 'string' && (await applicantUploadLimitReached(tx, found, slot)))
    throw new ApplicantDocumentLimitError();

  const dek = await getOrCreateTenantDek(tx, runtime.crypto, found.tenantId);
  const id = `ev_${randomUUID().slice(0, 12)}`;
  const storageKey = `${found.tenantId}/${found.id}/${id}.enc`;
  await config.storage.putObject(
    storageKey,
    runtime.crypto.encryptBytes(dek, found.tenantId, file.bytes),
    'application/octet-stream',
  );
  // The same lock serialises citation numbers and document upload admission per case.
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

export type ApplicantGate =
  | { ok: true; found: ApplicantCase }
  | { ok: false; status: 400 | 403 | 404; body: { error: string; message: string } };

/**
 * The case a link belongs to, if the applicant may send it anything now: it is waiting on them,
 * and they have agreed to the notice. Every route that takes something from them goes through here.
 */
export async function openForApplicant(runtime: DbRuntime, rawToken: string): Promise<ApplicantGate> {
  const found = await resolveApplicantCase(runtime, rawToken);
  if (!found) {
    return {
      ok: false,
      status: 404,
      body: { error: 'not_found', message: 'Verification link is invalid or expired.' },
    };
  }
  if (found.state !== 'awaiting_applicant') {
    return {
      ok: false,
      status: 400,
      body: { error: 'invalid_state', message: 'This verification is no longer taking anything from you.' },
    };
  }
  if (!found.applicantConsentedAt) {
    return {
      ok: false,
      status: 403,
      body: {
        error: 'consent_required',
        message: 'Read how your details are used, and agree, before sending anything.',
      },
    };
  }
  return { ok: true, found };
}
