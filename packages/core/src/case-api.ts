import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { isProductionAppUrl } from './web-address.ts';

/**
 * Where the applicant is sent when they finish. Set by the business through the API, so it may
 * point anywhere it likes, but only to an https address (or http on this machine, for trials).
 */
export const ReturnUrlSchema = z
  .url()
  .max(2000)
  .refine(isProductionAppUrl, 'Use an https:// address (http://localhost is accepted for testing).');

/**
 * The business's own data, echoed back in the case, its decision and its webhooks, and shown to
 * reviewers as the case's properties. Flat on purpose: it identifies things in the business's
 * system and must not carry personal data. Bounded because every webhook carries it.
 */
export const CaseMetadataSchema = z
  .record(
    z
      .string()
      .regex(/^[A-Za-z0-9_.-]{1,40}$/, 'Keys are up to 40 letters, digits, dots, dashes or underscores.'),
    z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
  )
  .refine((value) => Object.keys(value).length <= 50, 'At most 50 keys.')
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 8192,
    'At most 8 KB in all.',
  );
export type CaseMetadata = z.infer<typeof CaseMetadataSchema>;

// Crockford base32 without I, L, O and U: easy to read aloud and to type from a screenshot.
const REFERENCE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A reference people can read out to support, such as `KYC-7K3M-Q9XD`. Forty bits of randomness,
 * so a workspace would need about a million cases before two are likely to collide; the caller
 * still retries on the unique index.
 */
export function newReferenceCode(
  subjectType: 'person' | 'business',
  random: (max: number) => number = randomInt,
): string {
  const chars = Array.from({ length: 8 }, () => REFERENCE_ALPHABET[random(REFERENCE_ALPHABET.length)]);
  return `${subjectType === 'business' ? 'KYB' : 'KYC'}-${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}
