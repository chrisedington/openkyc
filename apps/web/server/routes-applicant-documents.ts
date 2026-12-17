import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { DocumentReading } from '@openkyc/agents';
import { appendAuditEvent, withTenant, type DbRuntime } from '@openkyc/db';
import { readIdentityDocument, readingFeedback, UPLOAD_SLOTS, type UploadSlot } from '@openkyc/pipeline';
import { decodeRgb, ImageRejected, measureQuality, normaliseUpload, qualityProblems } from '@openkyc/vision';
import {
  ApplicantDocumentLimitError,
  ApplicantWriteClosedError,
  MAX_UPLOADS_PER_SLOT,
  applicantUploadLimitReached,
  openForApplicant,
  storeApplicantEvidence,
} from './applicant-case.ts';
import type { ServerConfig } from './config.ts';
import { createRateLimiter, type AppVariables } from './middleware.ts';

export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

const SLOTS: Record<UploadSlot, { kind: string; title: string; pdf: boolean }> = {
  id_front: { kind: 'document', title: 'Identity document · front', pdf: false },
  id_back: { kind: 'document', title: 'Identity document · back', pdf: false },
  proof_of_address: { kind: 'proof_of_address', title: 'Proof of address', pdf: true },
  corporate_document: { kind: 'corporate_document', title: 'Company document', pdf: true },
};

const isPdf = (bytes: Buffer) => bytes.subarray(0, 5).toString('latin1') === '%PDF-';

/** Reads an upload on the server. Returns the bytes to store and what was read from them. */
async function prepareUpload(
  slot: UploadSlot,
  raw: Buffer,
): Promise<{ bytes: Buffer; mimeType: string; reading: DocumentReading }> {
  if (SLOTS[slot].pdf && isPdf(raw)) {
    // PDFs are stored as sent. The worker reads a proof of address's text when the case is
    // investigated (decision 0040); the web server never parses them.
    return { bytes: raw, mimeType: 'application/pdf', reading: { qualityProblems: [] } };
  }
  const { jpeg } = await normaliseUpload(raw);
  if (slot === 'id_front' || slot === 'id_back') {
    return {
      bytes: jpeg,
      mimeType: 'image/jpeg',
      reading: await readIdentityDocument(jpeg, slot === 'id_front' ? 'front' : 'back'),
    };
  }
  return {
    bytes: jpeg,
    mimeType: 'image/jpeg',
    reading: { qualityProblems: qualityProblems(measureQuality(await decodeRgb(jpeg))) },
  };
}

/**
 * Document uploads for the hosted flow: a file and which slot it fills, nothing else. The server
 * reads every image and stores what it read; retakes add a new upload and the newest one counts.
 */
export function registerApplicantDocumentRoutes(
  app: Hono<{ Variables: AppVariables }>,
  runtime: DbRuntime,
  config: ServerConfig,
): void {
  const limiter = createRateLimiter(config)({ name: 'applicant-documents', max: 30, windowMs: 60_000 });

  app.post(
    '/api/applicant/:token/documents',
    limiter,
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES + 64 * 1024,
      onError: (c) => c.json({ error: 'too_large', message: 'That file is over 12 MB.' }, 413),
    }),
    async (c) => {
      const gate = await openForApplicant(runtime, c.req.param('token'));
      if (!gate.ok) return c.json(gate.body, gate.status);
      const found = gate.found;
      const form = await c.req.parseBody().catch(() => null);
      const slot = z.enum(UPLOAD_SLOTS).safeParse(form?.['slot']);
      const file = form?.['file'];
      if (!slot.success || !(file instanceof File)) {
        return c.json({ error: 'validation_error', message: 'Send a slot and a file.' }, 400);
      }
      if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
        return c.json({ error: 'too_large', message: 'That file is empty or over 12 MB.' }, 413);
      }

      const limitResponse = () =>
        c.json(
          {
            error: 'upload_limit_reached',
            message: `You have sent this document ${MAX_UPLOADS_PER_SLOT} times, the most a case allows. The copies you sent are kept for review, so you can carry on.`,
          },
          409,
        );
      if (
        await withTenant(runtime.db, found.tenantId, (tx) =>
          applicantUploadLimitReached(tx, found, slot.data),
        )
      ) {
        return limitResponse();
      }

      let prepared: Awaited<ReturnType<typeof prepareUpload>>;
      try {
        prepared = await prepareUpload(slot.data, Buffer.from(await file.arrayBuffer()));
      } catch (error) {
        if (error instanceof ImageRejected) {
          return c.json({ error: error.code, message: error.message }, 422);
        }
        throw error;
      }

      const target = SLOTS[slot.data];
      const sha256 = createHash('sha256').update(prepared.bytes).digest('hex');
      let id: string;
      try {
        id = await withTenant(runtime.db, found.tenantId, async (tx) => {
          const evidenceId = await storeApplicantEvidence(
            runtime,
            config,
            tx,
            found,
            {
              kind: target.kind,
              title: target.title,
              bytes: prepared.bytes,
              mimeType: prepared.mimeType,
              sha256,
            },
            { metadata: { slot: slot.data }, payload: { reading: prepared.reading } },
          );
          await appendAuditEvent(tx, {
            tenantId: found.tenantId,
            caseId: found.id,
            action: 'applicant.document_uploaded',
            actorKind: 'applicant',
            metadata: { evidenceId, slot: slot.data },
          });
          return evidenceId;
        });
      } catch (error) {
        if (error instanceof ApplicantDocumentLimitError) {
          return limitResponse();
        }
        if (error instanceof ApplicantWriteClosedError)
          return c.json({ error: 'invalid_state', message: error.message }, 400);
        throw error;
      }

      return c.json(
        { ok: true, document: { id, slot: slot.data }, feedback: readingFeedback(prepared.reading) },
        201,
      );
    },
  );
}
