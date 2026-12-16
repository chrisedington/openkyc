import type { StorageAdapter } from '@openkyc/adapters';
import { judgeAddressProof, type AddressProofReading, type PersonProfile } from '@openkyc/core';
import type { DbRuntime } from '@openkyc/db';
import { readPdfLines } from '@openkyc/vision';

/** The PDF proof of address to read, found when the case was loaded. */
export interface AddressProofFile {
  evidenceId: string;
  storageKey: string;
  /** When the applicant sent it: the document's age is measured to here. */
  submittedAt: Date;
}

/**
 * Reads a PDF proof of address and judges what it states against the applicant's name and the
 * address the business sent. The document's text stays inside this function: it is not stored,
 * logged or given to a model. Runs outside any database transaction.
 */
export async function readAddressProof(
  runtime: DbRuntime,
  storage: StorageAdapter,
  dek: Buffer,
  tenantId: string,
  file: AddressProofFile,
  applicant: { person: PersonProfile | undefined; maxAgeDays: number },
): Promise<AddressProofReading> {
  const bytes = runtime.crypto.decryptBytes(dek, tenantId, await storage.getObject(file.storageKey));
  const text = await readPdfLines(bytes);
  if (text.status === 'not_read') return { evidenceId: file.evidenceId, status: 'not_read', why: text.why };
  const { legible, ...judged } = judgeAddressProof({
    pages: text.pages,
    name: applicant.person?.fullName,
    address: applicant.person?.address,
    submittedAt: file.submittedAt,
    maxAgeDays: applicant.maxAgeDays,
  });
  return legible
    ? { evidenceId: file.evidenceId, status: 'judged', ...judged }
    : { evidenceId: file.evidenceId, status: 'not_read', why: 'too_little_text' };
}
