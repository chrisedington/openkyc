import type { z } from 'zod';
import type { SubjectType } from './types.ts';

/**
 * Why a case was declined, in terms a business can pass on to the applicant. A reviewer picks one
 * with every decline; the decision read and the webhook carry it. The written reason is the record
 * for the business's own staff: it can name findings the applicant must not be told.
 */
export const DECLINE_REASONS = [
  'DOCUMENT_UNREADABLE',
  'DOCUMENT_EXPIRED',
  'DOCUMENT_NOT_ACCEPTED',
  'DOCUMENT_NOT_GENUINE',
  'DETAILS_MISMATCH',
  'SELFIE_MISMATCH',
  'SELFIE_NOT_LIVE',
  'ADDRESS_NOT_VERIFIED',
  'BUSINESS_NOT_VERIFIED',
  'OWNERSHIP_UNCLEAR',
  'ACTIVITY_NOT_ACCEPTED',
  'REQUIREMENTS_NOT_MET',
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

/**
 * The only reason a case with a confirmed sanctions match may be declined with, so neither OpenKYC
 * nor the business tells the applicant about the match.
 */
export const SANCTIONS_DECLINE_REASON: DeclineReason = 'REQUIREMENTS_NOT_MET';

export interface DeclineReasonCopy {
  /** What the reviewer picks from. */
  label: string;
  /** A sentence the business can show the applicant as it is. */
  forApplicant: string;
  /** The kinds of case it fits. */
  subjects: readonly SubjectType[];
}

const PERSON: readonly SubjectType[] = ['person'];
const BUSINESS: readonly SubjectType[] = ['business'];
const BOTH: readonly SubjectType[] = ['person', 'business'];

export const DECLINE_REASON_COPY: Readonly<Record<DeclineReason, DeclineReasonCopy>> = {
  DOCUMENT_UNREADABLE: {
    label: 'Document could not be read',
    forApplicant: 'We could not read your identity document.',
    subjects: PERSON,
  },
  DOCUMENT_EXPIRED: {
    label: 'Document has expired',
    forApplicant: 'Your identity document has expired.',
    subjects: PERSON,
  },
  DOCUMENT_NOT_ACCEPTED: {
    label: 'Document type not accepted',
    forApplicant: 'We cannot accept this type of identity document.',
    subjects: PERSON,
  },
  DOCUMENT_NOT_GENUINE: {
    label: 'Document may not be genuine',
    forApplicant: 'We could not confirm that your document is genuine.',
    subjects: BOTH,
  },
  DETAILS_MISMATCH: {
    label: 'Details do not match the document',
    forApplicant: 'The details you gave do not match your documents.',
    subjects: BOTH,
  },
  SELFIE_MISMATCH: {
    label: 'Selfie does not match the document',
    forApplicant: 'Your selfie does not match the photo on your identity document.',
    subjects: PERSON,
  },
  SELFIE_NOT_LIVE: {
    label: 'Selfie not taken live',
    forApplicant: 'We could not confirm that your selfie was taken live.',
    subjects: PERSON,
  },
  ADDRESS_NOT_VERIFIED: {
    label: 'Address could not be verified',
    forApplicant: 'We could not verify your address.',
    subjects: PERSON,
  },
  BUSINESS_NOT_VERIFIED: {
    label: 'Business could not be verified',
    forApplicant: 'We could not verify your business’s registration.',
    subjects: BUSINESS,
  },
  OWNERSHIP_UNCLEAR: {
    label: 'Ownership or control unclear',
    forApplicant: 'We could not confirm who owns or controls your business.',
    subjects: BUSINESS,
  },
  ACTIVITY_NOT_ACCEPTED: {
    label: 'Business activity not accepted',
    forApplicant: 'We cannot accept your business’s activity.',
    subjects: BUSINESS,
  },
  REQUIREMENTS_NOT_MET: {
    label: 'Does not meet our requirements',
    forApplicant: 'Your application does not meet our requirements.',
    subjects: BOTH,
  },
};

export const isDeclineReason = (value: unknown): value is DeclineReason =>
  typeof value === 'string' && (DECLINE_REASONS as readonly string[]).includes(value);

/** For a decision request: a decline names a decline reason, and an approval does not. */
export function declineReasonMatchesOutcome(
  value: { outcome: 'approved' | 'declined'; declineReason?: DeclineReason | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.outcome === 'declined' && !value.declineReason) {
    ctx.addIssue({
      code: 'custom',
      path: ['declineReason'],
      message: 'Pick a decline reason: what the business may tell the applicant.',
    });
  }
  if (value.outcome === 'approved' && value.declineReason) {
    ctx.addIssue({ code: 'custom', path: ['declineReason'], message: 'An approval has no decline reason.' });
  }
}

/** Why a decline with this reason is refused, or null when it may go ahead. */
export function declineReasonRefusal(
  declineReason: DeclineReason | undefined,
  hasConfirmedSanctions: boolean,
): { code: 'missing_decline_reason' | 'sanctions_decline_reason'; message: string } | null {
  if (!declineReason) {
    return {
      code: 'missing_decline_reason',
      message: 'A decline needs a decline reason the business can pass on.',
    };
  }
  if (hasConfirmedSanctions && declineReason !== SANCTIONS_DECLINE_REASON) {
    return {
      code: 'sanctions_decline_reason',
      message: `A case with a confirmed sanctions match is declined as ${SANCTIONS_DECLINE_REASON}, so the applicant is not told about the match.`,
    };
  }
  return null;
}
