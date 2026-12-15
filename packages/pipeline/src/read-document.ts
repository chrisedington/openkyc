import { z } from 'zod';
import type { DocumentReading } from '@openkyc/agents';
import {
  decodeRgb,
  detectFaces,
  measureQuality,
  qualityProblems,
  readIdBarcodes,
  readMrz,
  VisionUnavailable,
  type NormalisedImage,
} from '@openkyc/vision';

export const UPLOAD_SLOTS = ['id_front', 'id_back', 'proof_of_address', 'corporate_document'] as const;
/** Where an applicant upload goes. The upload route records it; only server code writes it. */
export type UploadSlot = (typeof UPLOAD_SLOTS)[number];
export const isUploadSlot = (v: unknown): v is UploadSlot =>
  typeof v === 'string' && (UPLOAD_SLOTS as readonly string[]).includes(v);

/** Longest barcode text kept. A South African ID card's PDF417 holds well under this. */
const MAX_BARCODE_TEXT = 2_000;

/**
 * Reads an identity document photo on the server: photo quality, the MRZ, ID barcodes and
 * whether a portrait is printed on it. Nothing the applicant sends besides the image is used.
 * When the models are not installed the reading says so, and the check goes to a person.
 */
export async function readIdentityDocument(
  image: NormalisedImage,
  side: 'front' | 'back',
): Promise<DocumentReading> {
  try {
    const rgb = await decodeRgb(image);
    const [faces, mrz, barcodes] = await Promise.all([
      detectFaces(rgb),
      readMrz(image),
      readIdBarcodes(image),
    ]);
    return {
      side,
      qualityProblems: qualityProblems(measureQuality(rgb)),
      portraitFound: faces.length > 0,
      ...(mrz ? { mrzLines: mrz.lines, mrzCorrections: mrz.changes } : {}),
      ...(barcodes.length > 0
        ? { barcodes: barcodes.map((b) => ({ format: b.format, text: b.text.slice(0, MAX_BARCODE_TEXT) })) }
        : {}),
    };
  } catch (error) {
    if (error instanceof VisionUnavailable)
      return { side, qualityProblems: [], notRead: 'vision_unavailable' };
    throw error;
  }
}

/** Plain-language feedback for the applicant, so a bad photo is retaken while they are still here. */
/** What the server found on an identity document photo, or null when it did not look. */
export interface DocumentFound {
  mrz: boolean;
  barcode: boolean;
  portrait: boolean;
}

export function readingFeedback(reading: DocumentReading): {
  readable: boolean;
  problems: string[];
  found: DocumentFound | null;
} {
  if (reading.notRead) return { readable: true, problems: [], found: null };
  const clear = reading.qualityProblems.length === 0;
  // Only identity documents have something to find; other documents are judged on photo quality.
  if (!reading.side) return { readable: clear, problems: reading.qualityProblems, found: null };
  const found = {
    mrz: (reading.mrzLines?.length ?? 0) > 0,
    barcode: (reading.barcodes?.length ?? 0) > 0,
    portrait: reading.portraitFound === true,
  };
  return {
    readable: (found.mrz || found.barcode || found.portrait) && clear,
    problems: reading.qualityProblems,
    found,
  };
}

const ReadingSchema = z.object({
  side: z.enum(['front', 'back']).optional(),
  mrzLines: z.array(z.string()).max(3).optional(),
  mrzCorrections: z.number().int().min(0).optional(),
  barcodes: z
    .array(z.object({ format: z.string(), text: z.string() }))
    .max(8)
    .optional(),
  portraitFound: z.boolean().optional(),
  qualityProblems: z.array(z.string()),
  notRead: z.literal('vision_unavailable').optional(),
});

/** The reading stored with an upload, or undefined when the server never read it. */
export function parseReading(value: unknown): DocumentReading | undefined {
  const parsed = ReadingSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
