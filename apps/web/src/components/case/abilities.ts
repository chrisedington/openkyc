import {
  requestableSteps,
  secondApprovalReasons,
  type RequestableStep,
  type RiskLevel,
} from '@openkyc/core/browser';
import { isClosed, type CaseDetailPayload } from './types.ts';

/** What the signed-in reviewer may do with the case as it stands. */
export interface CaseAbilities {
  decide: boolean;
  requestable: RequestableStep[];
  secondApprove: boolean;
  withdraw: boolean;
  /** An owner or admin may run the checks again on a case waiting in the queue. */
  rerun: boolean;
  /** The reviewer proposed the outcome a second reviewer must confirm. */
  ownProposal: boolean;
}

export function caseAbilities(
  data: CaseDetailPayload,
  userId: string | undefined,
  canAct: boolean,
  canConfirm: boolean,
  canManage: boolean,
) {
  const { state, firstReviewerUserId } = data.case;
  const local = !data.case.externalSource;
  const ownProposal = state === 'awaiting_second_approval' && !!userId && firstReviewerUserId === userId;
  return {
    requestable: requestableSteps(data.case.workflowSnapshot),
    decide: local && canAct && (state === 'ready_for_review' || state === 'in_review'),
    secondApprove: local && canConfirm && state === 'awaiting_second_approval' && !ownProposal,
    withdraw: local && canAct && !isClosed(state),
    rerun: local && canManage && state === 'ready_for_review' && !data.case.dataRemovedAt,
    ownProposal,
  } satisfies CaseAbilities;
}

export const hasConfirmedSanctions = (data: CaseDetailPayload) =>
  data.screeningMatches.some((m) => m.status === 'confirmed_match' && m.listCategory === 'sanctions');

/** Why this outcome on this case needs a second reviewer, by the same rules the server applies. */
export function secondReviewReasonsFor(data: CaseDetailPayload, outcome: 'approved' | 'declined'): string[] {
  const c = data.case;
  return secondApprovalReasons(
    c.policySnapshot,
    outcome,
    c.riskLevel as RiskLevel,
    hasConfirmedSanctions(data),
    c.secondApprovalReasons,
  );
}
