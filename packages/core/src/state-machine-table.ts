import type { PublicCaseStatus, WebhookEvent } from './case-status.ts';
import type { DeclineReason } from './decline-reasons.ts';
import type { CaseState, PolicyConfig, RiskLevel, TenantRole } from './types.ts';

export type CaseEvent =
  | { type: 'applicant_submitted'; requiredInputsPresent: boolean }
  | { type: 'applicant_timed_out' }
  | {
      type: 'investigation_completed';
      allChecksPassed: boolean;
      riskLevel: RiskLevel;
      possibleMatchCount: number;
      confirmedSanctionsCount: number;
      /** Why the flow's rules send the case to a person, whatever its checks found. Any one stops automatic approval. */
      reviewReasons: readonly string[];
      /** A run of the checks again, which always returns the case to a person. */
      rerun?: boolean;
    }
  | { type: 'investigation_timed_out' }
  | {
      /**
       * An owner or admin runs every check again, with the document readers and providers set up
       * now, as for a fresh submission.
       */
      type: 'rerun_requested';
      reason?: string;
      /** False once retention or an erasure has removed an applicant's file the checks read. */
      uploadsAvailable: boolean;
    }
  | { type: 'claimed' }
  | { type: 'released' }
  | { type: 'claim_expired' }
  | { type: 'information_requested'; reason: string; requestedSteps?: string[] }
  | {
      type: 'decided';
      outcome: 'approved' | 'declined';
      reason: string;
      /** Required with a decline: what the business may tell the applicant. */
      declineReason?: DeclineReason;
      hasConfirmedSanctions?: boolean;
      riskLevel?: RiskLevel;
    }
  | {
      /**
       * A person in the business's own system decided, and the business recorded it with an API key.
       * OpenKYC cannot verify who that person is: `decidedBy` is the business's ID for them.
       */
      type: 'api_decided';
      outcome: 'approved' | 'declined';
      reason: string;
      /** Required with a decline: what the business may tell the applicant. */
      declineReason?: DeclineReason;
      decidedBy: string;
      apiKeyId: string;
      riskLevel: RiskLevel;
      possibleMatchCount: number;
      hasConfirmedSanctions: boolean;
      /** From `screeningFinished`: screening ran for every name, whatever it found. */
      screeningFinished: boolean;
    }
  | { type: 'confirmed'; reason?: string }
  | { type: 'disagreed'; reason: string }
  | { type: 'withdrawn'; reason: string };

export type CaseEventType = CaseEvent['type'];

export type ActorKind = 'applicant' | 'api' | 'worker' | 'scheduler' | 'reviewer' | 'operator';

export interface TransitionActor {
  kind: ActorKind;
  userId?: string;
  role?: TenantRole;
}

export interface CaseSnapshot {
  id: string;
  tenantId: string;
  state: CaseState;
  claimedByUserId: string | null;
  firstReviewerUserId: string | null;
  pendingOutcome: 'approved' | 'declined' | null;
  /** The reason a decline gives the business: set by the first decision, kept through a second approval. */
  declineReason: DeclineReason | null;
  incomplete: boolean;
  policy: PolicyConfig;
  /** Why the case's questionnaire or flow rules need a second reviewer to confirm any decision on it. */
  secondApprovalReasons: readonly string[];
}

export type TimerKind =
  'applicant_timeout' | 'investigation_timeout' | 'review_sla' | 'claim_lease' | 'second_approval_sla';

export type TransitionEffect =
  | { type: 'cancel_timers'; state: CaseState }
  | { type: 'schedule_timer'; timer: TimerKind; runAtIso: string }
  | {
      type: 'enqueue_job';
      jobType: 'case.investigate';
      caseId: string;
      /**
       * A run of the checks again: the identity photos are read afresh first, and the case returns
       * to a person whatever the run finds.
       */
      rerun?: true;
    }
  | {
      type: 'emit_webhook';
      event: WebhookEvent;
      previousState: CaseState;
      newState: CaseState;
      previousStatus: PublicCaseStatus;
      status: PublicCaseStatus;
      trigger: CaseEventType;
    }
  | {
      type: 'alert_queue_owner';
      caseId: string;
      reason: string;
    }
  | {
      type: 'append_audit';
      action: string;
      previousState: CaseState;
      newState: CaseState;
      actorKind: ActorKind;
      actorUserId?: string;
      reason?: string;
      metadata?: Record<string, unknown>;
    };

export interface TransitionRow {
  from: CaseState | 'any_non_final';
  event: CaseEventType;
  to: CaseState | 'approved_or_declined';
  allowedActors: readonly ActorKind[];
  description: string;
}

export type TransitionResult =
  | {
      ok: true;
      state: CaseState;
      claimedByUserId: string | null;
      firstReviewerUserId: string | null;
      pendingOutcome: 'approved' | 'declined' | null;
      declineReason: DeclineReason | null;
      incomplete: boolean;
      effects: TransitionEffect[];
    }
  | {
      ok: false;
      code: TransitionRefusalCode;
      message: string;
    };

export type TransitionRefusalCode =
  | 'final_state'
  | 'invalid_transition'
  | 'unauthorized_actor'
  | 'guard_failed'
  | 'missing_reason'
  | 'missing_decline_reason'
  | 'sanctions_decline_reason'
  | 'same_reviewer'
  | 'claimed_by_reviewer'
  | 'api_decisions_off'
  | 'api_approvals_off'
  | 'missing_decider'
  | 'confirmed_sanctions'
  | 'screening_unresolved'
  | 'investigation_incomplete'
  | 'screening_not_finished';

export const TRANSITION_TABLE: readonly TransitionRow[] = [
  {
    from: 'awaiting_applicant',
    event: 'applicant_submitted',
    to: 'investigating',
    allowedActors: ['applicant', 'api'],
    description: 'Applicant or API submits required inputs',
  },
  {
    from: 'awaiting_applicant',
    event: 'applicant_timed_out',
    to: 'expired',
    allowedActors: ['scheduler'],
    description: 'Applicant did not complete before applicant_timeout',
  },
  {
    from: 'investigating',
    event: 'investigation_completed',
    to: 'ready_for_review',
    allowedActors: ['worker'],
    description: 'Investigation completed; handed to a reviewer',
  },
  {
    from: 'investigating',
    event: 'investigation_completed',
    to: 'approved',
    allowedActors: ['worker'],
    description: 'Policy permits auto-approval, all checks passed, zero matches',
  },
  {
    from: 'investigating',
    event: 'investigation_timed_out',
    to: 'ready_for_review',
    allowedActors: ['scheduler'],
    description: 'Investigation timed out; flagged incomplete and routed to review',
  },
  {
    from: 'ready_for_review',
    event: 'rerun_requested',
    to: 'investigating',
    allowedActors: ['reviewer'],
    description: 'An owner or admin runs the checks again with the readers and providers set up now',
  },
  {
    from: 'ready_for_review',
    event: 'claimed',
    to: 'in_review',
    allowedActors: ['reviewer'],
    description: 'Reviewer claims case for review',
  },
  {
    from: 'ready_for_review',
    event: 'api_decided',
    to: 'approved_or_declined',
    allowedActors: ['api'],
    description: 'The business decides through the API for a person it names, where the policy allows it',
  },
  {
    from: 'ready_for_review',
    event: 'api_decided',
    to: 'awaiting_second_approval',
    allowedActors: ['api'],
    description: 'As above; the policy or the case rules need a second approver',
  },
  {
    from: 'in_review',
    event: 'released',
    to: 'ready_for_review',
    allowedActors: ['reviewer'],
    description: 'The reviewer holding the claim releases it back to the queue',
  },
  {
    from: 'in_review',
    event: 'claim_expired',
    to: 'ready_for_review',
    allowedActors: ['scheduler'],
    description: 'Idle claim lease expired',
  },
  {
    from: 'in_review',
    event: 'information_requested',
    to: 'awaiting_applicant',
    allowedActors: ['reviewer'],
    description: 'The reviewer holding the claim requests more information with a written reason',
  },
  {
    from: 'in_review',
    event: 'decided',
    to: 'approved_or_declined',
    allowedActors: ['reviewer'],
    description: 'The reviewer holding the claim decides with a written reason; no second approval needed',
  },
  {
    from: 'in_review',
    event: 'decided',
    to: 'awaiting_second_approval',
    allowedActors: ['reviewer'],
    description:
      'The reviewer holding the claim decides with a written reason; policy requires a second approver',
  },
  {
    from: 'awaiting_second_approval',
    event: 'confirmed',
    to: 'approved_or_declined',
    allowedActors: ['reviewer'],
    description: 'Second approver (different person) confirms proposed decision',
  },
  {
    from: 'awaiting_second_approval',
    event: 'disagreed',
    to: 'in_review',
    allowedActors: ['reviewer'],
    description: 'Second approver disagrees with written reason; returned to first reviewer',
  },
  {
    from: 'any_non_final',
    event: 'withdrawn',
    to: 'withdrawn',
    allowedActors: ['operator', 'api'],
    description: 'Operator cancels case with written reason',
  },
] as const;
