import {
  FINAL_CASE_STATES,
  isAdminRole,
  SECOND_APPROVER_ROLES,
  type CaseState,
  type TenantRole,
} from './types.ts';
import {
  canAutoApprove,
  hasText,
  makeSuccess,
  needsSecondApproval,
  ruleReasonsOf,
} from './state-machine-effects.ts';
import { decideThroughApi } from './api-decision.ts';
import { declineReasonRefusal } from './decline-reasons.ts';

export { applicantTimer, secondApprovalReasons } from './state-machine-effects.ts';
import type { CaseEvent, CaseSnapshot, TransitionActor, TransitionResult } from './state-machine-table.ts';

export * from './state-machine-table.ts';

const REVIEWER_ROLES: ReadonlySet<TenantRole> = new Set(['owner', 'admin', 'reviewer', 'senior_reviewer']);
const SECOND_APPROVERS: ReadonlySet<TenantRole> = new Set(SECOND_APPROVER_ROLES);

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
        // A run of the checks again goes back to a person: what reviewers judged on the case, such
        // as dismissed matches, must not turn into an approval nobody recorded.
        const autoApprove =
          !event.rerun &&
          canAutoApprove(
            current.policy,
            event.riskLevel,
            event.allChecksPassed,
            event.possibleMatchCount,
            event.confirmedSanctionsCount,
            event.reviewReasons,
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
            ...(event.rerun ? { rerun: true } : {}),
            ...(event.reviewReasons.length > 0 ? { reviewReasons: [...event.reviewReasons] } : {}),
          },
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
      if (event.type === 'api_decided') return decideThroughApi(current, event, actor, now);
      if (event.type === 'rerun_requested') {
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !isAdminRole(actor.role)) {
          return {
            ok: false,
            code: 'unauthorized_actor',
            message: 'Only an owner or admin may run the checks again.',
          };
        }
        // Without the files, a run would replace what was read with "nothing was submitted".
        if (!event.uploadsAvailable) {
          return {
            ok: false,
            code: 'guard_failed',
            message: "The applicant's files have been removed, so the checks cannot run again.",
          };
        }
        return makeSuccess(current, 'investigating', event, actor, now, {
          incomplete: false,
          rerun: true,
          reason: event.reason?.trim() || undefined,
        });
      }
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
      if (event.type === 'api_decided') {
        return {
          ok: false,
          code: 'claimed_by_reviewer',
          message:
            'A reviewer has this case open in the console. It is theirs to decide until they release it.',
        };
      }
      // Only a claim reserves the case. One handed back by a second approver who disagreed with a
      // decision made through the API has no first reviewer, so nobody holds it and any reviewer may
      // take it on, rather than everyone waiting for the lease to run out.
      if (
        (event.type === 'released' || event.type === 'information_requested' || event.type === 'decided') &&
        actor.kind === 'reviewer' &&
        current.claimedByUserId !== null &&
        actor.userId !== current.claimedByUserId
      ) {
        return {
          ok: false,
          code: 'claimed_by_reviewer',
          message: 'Only the reviewer who claimed this case may change it.',
        };
      }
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
        const declineRefusal =
          event.outcome === 'declined'
            ? declineReasonRefusal(event.declineReason, Boolean(event.hasConfirmedSanctions))
            : null;
        if (declineRefusal) return { ok: false, ...declineRefusal };
        const declineReason = event.outcome === 'declined' ? (event.declineReason ?? null) : null;
        const riskLevel = event.riskLevel ?? 'low';
        const requiresSecond = needsSecondApproval(
          current.policy,
          event.outcome,
          riskLevel,
          Boolean(event.hasConfirmedSanctions),
          current.secondApprovalReasons,
        );
        if (requiresSecond) {
          return makeSuccess(current, 'awaiting_second_approval', event, actor, now, {
            claimedByUserId: null,
            firstReviewerUserId: actor.userId,
            pendingOutcome: event.outcome,
            declineReason,
            reason: event.reason.trim(),
            auditMetadata: {
              proposedOutcome: event.outcome,
              riskLevel,
              ...(declineReason ? { declineReason } : {}),
              ...ruleReasonsOf(current),
            },
          });
        }
        return makeSuccess(current, event.outcome, event, actor, now, {
          claimedByUserId: null,
          firstReviewerUserId: actor.userId,
          pendingOutcome: null,
          declineReason,
          reason: event.reason.trim(),
          auditMetadata: { outcome: event.outcome, riskLevel, ...(declineReason ? { declineReason } : {}) },
        });
      }
      break;
    }

    case 'awaiting_second_approval': {
      if (event.type === 'confirmed') {
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !SECOND_APPROVERS.has(actor.role)) {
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
        if (actor.kind !== 'reviewer' || !actor.userId || !actor.role || !SECOND_APPROVERS.has(actor.role)) {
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
          declineReason: null,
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
