import { z } from 'zod';
import { DOCUMENT_PROFILE_FIELDS } from './mrz.ts';

/**
 * What the console shows from a check's findings. A check's `data` is written by the server, but
 * older checks lack newer fields, so these read leniently: anything missing reads as unknown.
 */

export const FieldComparisonSchema = z.object({
  field: z.enum(DOCUMENT_PROFILE_FIELDS),
  inApplication: z.string(),
  onDocument: z.string(),
  matches: z.boolean(),
});

const MrzSummarySchema = z.object({
  format: z.string().nullish(),
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  birthDate: z.string().nullish(),
  sex: z.string().nullish(),
  nationality: z.string().nullish(),
  documentNumber: z.string().nullish(),
  issuingState: z.string().nullish(),
  expirationDate: z.string().nullish(),
  isExpired: z.boolean().nullish(),
  isSpecimen: z.boolean().nullish(),
  checkDigitsValid: z.boolean().nullish(),
});

/** An identity document check: what was read, and how it compares with the application. */
export const DocumentFindingsSchema = z.object({
  source: z.enum(['mrz', 'za_id_barcode']),
  comparisons: z.array(FieldComparisonSchema).catch([]),
  mrz: MrzSummarySchema.optional().catch(undefined),
  idNumber: z.string().optional().catch(undefined),
  /** What a South African ID number says about its holder. */
  za: z
    .object({
      valid: z.boolean(),
      dateOfBirth: z.string().nullable(),
      sex: z.string().nullable(),
      citizenship: z.string().nullable(),
    })
    .optional()
    .catch(undefined),
});
export type DocumentFindings = z.infer<typeof DocumentFindingsSchema>;

/** The face check: whether the person was live, and how their face compares with the document's. */
export const FaceFindingsSchema = z.object({
  liveness: z.object({
    status: z.enum(['passed', 'failed', 'not_run']),
    method: z.string(),
    detail: z.string(),
  }),
  match: z.object({
    similarity: z.number().nullable(),
    threshold: z.number(),
    reviewBelow: z.number(),
    portraitOnMrzImage: z.boolean(),
    detail: z.string(),
  }),
  policyTrustsLiveness: z.boolean().optional().catch(undefined),
});
export type FaceFindings = z.infer<typeof FaceFindingsSchema>;
