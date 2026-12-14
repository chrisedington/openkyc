import type { CaseState } from './types.ts';

/**
 * The status an API client sees. Coarser than the case state: an integrator needs to know whether
 * to wait for the applicant, wait for OpenKYC, or act on a decision, not which queue a case is in.
 */
export const PUBLIC_CASE_STATUSES = [
  'awaiting_applicant',
  'processing',
  'in_review',
  'approved',
  'declined',
  'expired',
  'withdrawn',
] as const;
export type PublicCaseStatus = (typeof PUBLIC_CASE_STATUSES)[number];

const STATUS_OF: Record<CaseState, PublicCaseStatus> = {
  awaiting_applicant: 'awaiting_applicant',
  investigating: 'processing',
  ready_for_review: 'in_review',
  in_review: 'in_review',
  awaiting_second_approval: 'in_review',
  approved: 'approved',
  declined: 'declined',
  expired: 'expired',
  withdrawn: 'withdrawn',
};

export function publicCaseStatus(state: CaseState): PublicCaseStatus {
  return STATUS_OF[state];
}
