import { CASE_WEBHOOK_EVENT, publicCaseStatus } from './case-status.ts';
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
): boolean {
  if (!policy.autoApprove.enabled) return false;
  if (!allChecksPassed) return false;
  if (possibleMatchCount > 0 || confirmedSanctionsCount > 0) return false;
  if (riskLevel === 'high') return false;
  if (policy.autoApprove.maxRiskLevel === 'low' && riskLevel !== 'low') return false;
  return true;
}

export function needsSecondApproval(
  policy: PolicyConfig,
  outcome: 'approved' | 'declined',
  riskLevel: RiskLevel,
  hasConfirmedSanctions: boolean,
): boolean {
  if (hasConfirmedSanctions && policy.secondApproval.requiredOnConfirmedSanctions) return true;
  if (riskLevel === 'high' && policy.secondApproval.requiredOnHighRisk) return true;
  if (outcome === 'declined' && policy.secondApproval.requiredOnDecline) return true;
  return false;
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
    incomplete?: boolean;
    reason?: string;
    extraEffects?: TransitionEffect[];
    auditMetadata?: Record<string, unknown>;
  } = {},
): TransitionResult {
  const effects: TransitionEffect[] = [{ type: 'cancel_timers', state: current.state }];
  const t = current.policy.timeouts;

  if (nextState === 'awaiting_applicant') {
    effects.push({
      type: 'schedule_timer',
      timer: 'applicant_timeout',
      runAtIso: addHours(now, t.applicantHours),
    });
  } else if (nextState === 'investigating') {
    effects.push({
      type: 'schedule_timer',
      timer: 'investigation_timeout',
      runAtIso: addMinutes(now, t.investigationMinutes),
    });
    effects.push({ type: 'enqueue_job', jobType: 'case.investigate', caseId: current.id });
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
    incomplete: overrides.incomplete !== undefined ? overrides.incomplete : current.incomplete,
    effects,
  };
}
