import { CASE_WEBHOOK_EVENT, publicCaseStatus } from './case-status.ts';
import type { DeclineReason } from './decline-reasons.ts';
import type {
  CaseEvent,
  CaseSnapshot,
  TransitionActor,
  TransitionEffect,
  TransitionResult,
} from './state-machine-table.ts';
import type { CaseState, PolicyConfig, RiskLevel } from './types.ts';

// Building blocks the transition functions share. Not exported from the package.

export function addMinutes(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

export function addHours(now: Date, hours: number): string {
  return new Date(now.getTime() + hours * 3_600_000).toISOString();
}

export function hasText(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length >= 3;
}

export function canAutoApprove(
  policy: PolicyConfig,
  riskLevel: RiskLevel,
  allChecksPassed: boolean,
  possibleMatchCount: number,
  confirmedSanctionsCount: number,
  reviewReasons: readonly string[],
): boolean {
  if (!policy.autoApprove.enabled) return false;
  if (reviewReasons.length > 0) return false;
  if (!allChecksPassed) return false;
  if (possibleMatchCount > 0 || confirmedSanctionsCount > 0) return false;
  if (riskLevel === 'high') return false;
  if (policy.autoApprove.maxRiskLevel === 'low' && riskLevel !== 'low') return false;
  return true;
}

/**
 * Why a decision on a case needs a second reviewer to confirm it, in words for the first reviewer: the
 * case's own questionnaire and flow rules, then the policy's. Empty when one reviewer is enough.
 */
export function secondApprovalReasons(
  policy: PolicyConfig,
  outcome: 'approved' | 'declined',
  riskLevel: RiskLevel,
  hasConfirmedSanctions: boolean,
  ruleReasons: readonly string[],
): string[] {
  const reasons = [...ruleReasons];
  if (hasConfirmedSanctions && policy.secondApproval.requiredOnConfirmedSanctions) {
    reasons.push('A sanctions match on this case is confirmed.');
  }
  if (riskLevel === 'high' && policy.secondApproval.requiredOnHighRisk)
    reasons.push('This case is high risk.');
  if (outcome === 'declined' && policy.secondApproval.requiredOnDecline) {
    reasons.push('The policy has a second reviewer confirm every decline.');
  }
  return reasons;
}

export function needsSecondApproval(...args: Parameters<typeof secondApprovalReasons>): boolean {
  return secondApprovalReasons(...args).length > 0;
}

/** The rule reasons that sent a decision to a second reviewer, for its audit entry. */
export function ruleReasonsOf(current: CaseSnapshot): { secondApprovalReasons?: string[] } {
  return current.secondApprovalReasons.length > 0
    ? { secondApprovalReasons: [...current.secondApprovalReasons] }
    : {};
}

export function applicantTimer(now: Date, policy: PolicyConfig) {
  return {
    type: 'schedule_timer',
    timer: 'applicant_timeout',
    runAtIso: addHours(now, policy.timeouts.applicantHours),
  } as const;
}

export function makeSuccess(
  current: CaseSnapshot,
  nextState: CaseState,
  event: CaseEvent,
  actor: TransitionActor,
  now: Date,
  overrides: {
    claimedByUserId?: string | null;
    firstReviewerUserId?: string | null;
    pendingOutcome?: 'approved' | 'declined' | null;
    declineReason?: DeclineReason | null;
    incomplete?: boolean;
    reason?: string;
    /** For a run of the checks again: photos read afresh, and the case back to a person. */
    rerun?: boolean;
    extraEffects?: TransitionEffect[];
    auditMetadata?: Record<string, unknown>;
  } = {},
): TransitionResult {
  const effects: TransitionEffect[] = [{ type: 'cancel_timers', state: current.state }];
  const t = current.policy.timeouts;

  if (nextState === 'awaiting_applicant') {
    effects.push(applicantTimer(now, current.policy));
  } else if (nextState === 'investigating') {
    effects.push({
      type: 'schedule_timer',
      timer: 'investigation_timeout',
      runAtIso: addMinutes(now, t.investigationMinutes),
    });
    effects.push({
      type: 'enqueue_job',
      jobType: 'case.investigate',
      caseId: current.id,
      ...(overrides.rerun ? { rerun: true as const } : {}),
    });
  } else if (nextState === 'ready_for_review') {
    effects.push({ type: 'schedule_timer', timer: 'review_sla', runAtIso: addHours(now, t.reviewSlaHours) });
  } else if (nextState === 'in_review') {
    effects.push({
      type: 'schedule_timer',
      timer: 'claim_lease',
      runAtIso: addMinutes(now, t.claimLeaseMinutes),
    });
  } else if (nextState === 'awaiting_second_approval') {
    effects.push({
      type: 'schedule_timer',
      timer: 'second_approval_sla',
      runAtIso: addHours(now, t.secondApprovalSlaHours),
    });
  }

  if (overrides.extraEffects) {
    effects.push(...overrides.extraEffects);
  }

  const previousStatus = publicCaseStatus(current.state);
  const status = publicCaseStatus(nextState);
  if (status !== previousStatus) {
    effects.push({
      type: 'emit_webhook',
      event: CASE_WEBHOOK_EVENT,
      previousState: current.state,
      newState: nextState,
      previousStatus,
      status,
      trigger: event.type,
    });
  }

  effects.push({
    type: 'append_audit',
    action: `case.${event.type}`,
    previousState: current.state,
    newState: nextState,
    actorKind: actor.kind,
    actorUserId: actor.userId,
    reason: overrides.reason,
    metadata: overrides.auditMetadata,
  });

  return {
    ok: true,
    state: nextState,
    claimedByUserId:
      overrides.claimedByUserId !== undefined ? overrides.claimedByUserId : current.claimedByUserId,
    firstReviewerUserId:
      overrides.firstReviewerUserId !== undefined
        ? overrides.firstReviewerUserId
        : current.firstReviewerUserId,
    pendingOutcome:
      overrides.pendingOutcome !== undefined ? overrides.pendingOutcome : current.pendingOutcome,
    declineReason: overrides.declineReason !== undefined ? overrides.declineReason : current.declineReason,
    incomplete: overrides.incomplete !== undefined ? overrides.incomplete : current.incomplete,
    effects,
  };
}
