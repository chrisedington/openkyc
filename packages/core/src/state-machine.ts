import {
  FINAL_CASE_STATES,
  type CaseState,
  type PolicyConfig,
  type RiskLevel,
  type TenantRole,
} from './types.ts';
import { CASE_WEBHOOK_EVENT, publicCaseStatus } from './case-status.ts';
import type {
  CaseEvent,
  CaseSnapshot,
  TransitionActor,
  TransitionEffect,
  TransitionResult,
} from './state-machine-table.ts';

export * from './state-machine-table.ts';

const REVIEWER_ROLES: ReadonlySet<TenantRole> = new Set(['owner', 'admin', 'reviewer', 'senior_reviewer']);
const SECOND_APPROVER_ROLES: ReadonlySet<TenantRole> = new Set(['owner', 'admin', 'senior_reviewer']);

function addMinutes(now: Date, minutes: number): string {
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

function addHours(now: Date, hours: number): string {
  return new Date(now.getTime() + hours * 3_600_000).toISOString();
}

function hasText(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().length >= 3;
}

function canAutoApprove(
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

function needsSecondApproval(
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

function makeSuccess(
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

export function transition(
  current: CaseSnapshot,
  event: CaseEvent,
  actor: TransitionActor,
  now: Date = new Date(),
): TransitionResult {
  if (FINAL_CASE_STATES.has(current.state)) {
    return {
      ok: false,
      code: 'final_state',
      message: `Case is in final state "${current.state}" and cannot transition.`,
    };
  }

  if (event.type === 'withdrawn') {
    if (actor.kind !== 'operator' && actor.kind !== 'api') {
      return {
        ok: false,
        code: 'unauthorized_actor',
        message: 'Only an operator or API key may withdraw a case.',
      };
    }
    if (!hasText(event.reason)) {
      return { ok: false, code: 'missing_reason', message: 'Withdrawing a case requires a written reason.' };
    }
    return makeSuccess(current, 'withdrawn', event, actor, now, {
      claimedByUserId: null,
      pendingOutcome: null,
      reason: event.reason.trim(),
    });
  }

  switch (current.state) {
    case 'awaiting_applicant': {
      if (event.type === 'applicant_submitted') {
        if (actor.kind !== 'applicant' && actor.kind !== 'api') {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only the applicant or API may submit inputs.',
          };
        }
        if (!event.requiredInputsPresent) {
          return { ok: false, code: 'guard_failed', message: 'Required applicant inputs are incomplete.' };
        }
        return makeSuccess(current, 'investigating', event, actor, now, { incomplete: false });
      }
      if (event.type === 'applicant_timed_out') {
        if (actor.kind !== 'scheduler') {
          return { ok: false, code: 'unauthorized_actor', message: 'Only the scheduler may expire a case.' };
        }
        return makeSuccess(current, 'expired', event, actor, now, { reason: 'Applicant timeout reached' });
      }
      break;
    }

    case 'investigating': {
      if (event.type === 'investigation_completed') {
        if (actor.kind !== 'worker') {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only the worker may complete an investigation.',
          };
        }
        const autoApprove = canAutoApprove(
          current.policy,
          event.riskLevel,
          event.allChecksPassed,
          event.possibleMatchCount,
          event.confirmedSanctionsCount,
        );
        const nextState: CaseState = autoApprove ? 'approved' : 'ready_for_review';
        return makeSuccess(current, nextState, event, actor, now, {
          reason: autoApprove
            ? `Auto-approved under policy ${current.policy.slug} v${current.policy.version}`
            : undefined,
          auditMetadata: {
            riskLevel: event.riskLevel,
            allChecksPassed: event.allChecksPassed,
            possibleMatchCount: event.possibleMatchCount,
            autoApproved: autoApprove,
          },
        });
      }
      if (event.type === 'information_needed') {
        if (actor.kind !== 'worker') {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only the worker may emit information_needed.',
          };
        }
        if (!current.policy.allowAutomaticRfi) {
          return {
            ok: false,
            code: 'guard_failed',
            message: 'Policy does not permit automatic information requests.',
          };
        }
        return makeSuccess(current, 'awaiting_applicant', event, actor, now, {
          reason: event.message ?? 'Additional information required by policy',
          auditMetadata: { requestedSteps: event.requestedSteps ?? [] },
        });
      }
      if (event.type === 'investigation_timed_out') {
        if (actor.kind !== 'scheduler') {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only the scheduler may time out investigations.',
          };
        }
        return makeSuccess(current, 'ready_for_review', event, actor, now, {
          incomplete: true,
          reason: 'Investigation timed out; flagged incomplete',
          extraEffects: [
            { type: 'alert_queue_owner', caseId: current.id, reason: 'Investigation timed out' },
          ],
        });
      }
      break;
    }

    case 'ready_for_review': {
      if (event.type === 'claimed') {
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !REVIEWER_ROLES.has(actor.role)) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'A reviewer role is required to claim this case.',
          };
        }
        return makeSuccess(current, 'in_review', event, actor, now, { claimedByUserId: actor.userId });
      }
      break;
    }

    case 'in_review': {
      if (event.type === 'released') {
        if (actor.kind !== 'reviewer') {
          return { ok: false, code: 'unauthorized_actor', message: 'Only a reviewer may release a claim.' };
        }
        return makeSuccess(current, 'ready_for_review', event, actor, now, { claimedByUserId: null });
      }
      if (event.type === 'claim_expired') {
        if (actor.kind !== 'scheduler') {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only the scheduler may expire a claim lease.',
          };
        }
        return makeSuccess(current, 'ready_for_review', event, actor, now, {
          claimedByUserId: null,
          reason: 'Reviewer claim lease expired',
        });
      }
      if (event.type === 'information_requested') {
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !REVIEWER_ROLES.has(actor.role)) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'A reviewer role is required to request info.',
          };
        }
        if (!hasText(event.reason)) {
          return {
            ok: false,
            code: 'missing_reason',
            message: 'Requesting information requires a written reason.',
          };
        }
        return makeSuccess(current, 'awaiting_applicant', event, actor, now, {
          claimedByUserId: null,
          reason: event.reason.trim(),
          auditMetadata: { requestedSteps: event.requestedSteps ?? [] },
        });
      }
      if (event.type === 'decided') {
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !REVIEWER_ROLES.has(actor.role)) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'A reviewer role is required to decide a case.',
          };
        }
        if (!hasText(event.reason)) {
          return { ok: false, code: 'missing_reason', message: 'A decision requires a written reason.' };
        }
        const riskLevel = event.riskLevel ?? 'low';
        const requiresSecond = needsSecondApproval(
          current.policy,
          event.outcome,
          riskLevel,
          Boolean(event.hasConfirmedSanctions),
        );
        if (requiresSecond) {
          return makeSuccess(current, 'awaiting_second_approval', event, actor, now, {
            claimedByUserId: null,
            firstReviewerUserId: actor.userId,
            pendingOutcome: event.outcome,
            reason: event.reason.trim(),
            auditMetadata: { proposedOutcome: event.outcome, riskLevel },
          });
        }
        return makeSuccess(current, event.outcome, event, actor, now, {
          claimedByUserId: null,
          firstReviewerUserId: actor.userId,
          pendingOutcome: null,
          reason: event.reason.trim(),
          auditMetadata: { outcome: event.outcome, riskLevel },
        });
      }
      break;
    }

    case 'awaiting_second_approval': {
      if (event.type === 'confirmed') {
        if (
          actor.kind !== 'reviewer' ||
          !actor.userId ||
          !actor.role ||
          !SECOND_APPROVER_ROLES.has(actor.role)
        ) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'A senior reviewer, admin, or owner is required for second approval.',
          };
        }
        if (current.firstReviewerUserId && actor.userId === current.firstReviewerUserId) {
          return {
            ok: false,
            code: 'same_reviewer',
            message: 'The second approver must be a different person from the first reviewer.',
          };
        }
        if (!current.pendingOutcome) {
          return {
            ok: false,
            code: 'guard_failed',
            message: 'No pending outcome recorded for confirmation.',
          };
        }
        return makeSuccess(current, current.pendingOutcome, event, actor, now, {
          claimedByUserId: null,
          pendingOutcome: null,
          reason: event.reason?.trim() || `Second approval confirmed (${current.pendingOutcome})`,
        });
      }
      if (event.type === 'disagreed') {
        if (
          actor.kind !== 'reviewer' ||
          !actor.userId ||
          !actor.role ||
          !SECOND_APPROVER_ROLES.has(actor.role)
        ) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'A senior reviewer, admin, or owner is required to disagree on second approval.',
          };
        }
        if (current.firstReviewerUserId && actor.userId === current.firstReviewerUserId) {
          return {
            ok: false,
            code: 'same_reviewer',
            message: 'The second approver must be a different person from the first reviewer.',
          };
        }
        if (!hasText(event.reason)) {
          return { ok: false, code: 'missing_reason', message: 'Disagreeing requires a written reason.' };
        }
        return makeSuccess(current, 'in_review', event, actor, now, {
          claimedByUserId: current.firstReviewerUserId,
          pendingOutcome: null,
          reason: event.reason.trim(),
        });
      }
      break;
    }
  }

  return {
    ok: false,
    code: 'invalid_transition',
    message: `Event "${event.type}" is not valid from state "${current.state}".`,
  };
}
