import { declineReasonRefusal } from './decline-reasons.ts';
import { hasUnscreenedNames, type CheckReasonCode } from './reason-codes.ts';
import { hasText, makeSuccess, needsSecondApproval, ruleReasonsOf } from './state-machine-effects.ts';
import type { CheckStatus } from './types.ts';
import type {
  CaseEvent,
  CaseSnapshot,
  TransitionActor,
  TransitionRefusalCode,
  TransitionResult,
} from './state-machine-table.ts';

type ApiDecided = Extract<CaseEvent, { type: 'api_decided' }>;

// A possible match is a finding of a screen that ran; resolving it is the separate match gate.
const MATCH_FINDINGS: ReadonlySet<string> = new Set<CheckReasonCode>([
  'POSSIBLE_SANCTIONS_MATCH',
  'POSSIBLE_PEP_MATCH',
  'POSSIBLE_WATCHLIST_MATCH',
  'ADVERSE_MEDIA_FOUND',
]);

/**
 * Whether sanctions screening ran for every name on the case. No matches means nothing when the
 * list was not loaded or the provider was down, so an approval through the API needs this.
 */
export function screeningFinished(
  checks: ReadonlyArray<{ kind: string; status: CheckStatus; reasonCodes: readonly string[] }>,
): boolean {
  const screens = checks.filter((c) => c.kind === 'sanctions_pep');
  return (
    screens.length > 0 &&
    screens.every(
      (c) =>
        (c.status === 'passed' && !hasUnscreenedNames(c.reasonCodes)) ||
        (c.status === 'review' &&
          c.reasonCodes.length > 0 &&
          c.reasonCodes.every((code) => MATCH_FINDINGS.has(code))),
    )
  );
}

const refuse = (code: TransitionRefusalCode, message: string): TransitionResult => ({
  ok: false,
  code,
  message,
});

/**
 * A decision made by a person in the business's own system, recorded through the API. It is off
 * unless the case's policy allows it, and approving needs its own switch. It applies only to a case
 * waiting in the review queue: one a reviewer has open is theirs to decide.
 */
export function decideThroughApi(
  current: CaseSnapshot,
  event: ApiDecided,
  actor: TransitionActor,
  now: Date,
): TransitionResult {
  if (actor.kind !== 'api') {
    return refuse('unauthorized_actor', 'Only an API key may record a decision made outside OpenKYC.');
  }
  const allowed = current.policy.apiDecisions;
  if (!allowed?.enabled) {
    return refuse(
      'api_decisions_off',
      'This case was opened under a policy version that does not accept decisions through the API. Allowing them applies to cases opened afterwards.',
    );
  }
  if (event.outcome === 'approved' && !allowed.allowApprove) {
    return refuse(
      'api_approvals_off',
      'This case was opened under a policy version that accepts declines through the API, not approvals. Approve it in the console.',
    );
  }
  if (event.decidedBy.trim().length === 0) {
    return refuse('missing_decider', 'Say who decided: decidedBy is your ID for the person.');
  }
  if (!hasText(event.reason)) {
    return refuse('missing_reason', 'A decision requires a written reason.');
  }
  if (event.outcome === 'declined') {
    const refusal = declineReasonRefusal(event.declineReason, event.hasConfirmedSanctions);
    if (refusal) return refuse(refusal.code, refusal.message);
  }
  if (event.outcome === 'approved' && event.hasConfirmedSanctions) {
    return refuse(
      'confirmed_sanctions',
      'A case with a confirmed sanctions match is never approved through the API.',
    );
  }
  if (event.outcome === 'approved' && event.possibleMatchCount > 0) {
    return refuse(
      'screening_unresolved',
      'Resolve the possible screening matches in the console before approving.',
    );
  }
  if (event.outcome === 'approved' && current.incomplete) {
    return refuse(
      'investigation_incomplete',
      'The investigation did not finish, so some checks are missing. Approve it in the console.',
    );
  }
  if (event.outcome === 'approved' && !event.screeningFinished) {
    return refuse(
      'screening_not_finished',
      'Sanctions screening did not run for every name on this case. Approve it in the console.',
    );
  }

  const reason = event.reason.trim();
  const declineReason = event.outcome === 'declined' ? (event.declineReason ?? null) : null;
  const audit = {
    outcome: event.outcome,
    ...(declineReason ? { declineReason } : {}),
    riskLevel: event.riskLevel,
    decidedBy: event.decidedBy.trim(),
    apiKeyId: event.apiKeyId,
  };
  if (
    needsSecondApproval(
      current.policy,
      event.outcome,
      event.riskLevel,
      event.hasConfirmedSanctions,
      current.secondApprovalReasons,
    )
  ) {
    return makeSuccess(current, 'awaiting_second_approval', event, actor, now, {
      claimedByUserId: null,
      firstReviewerUserId: null,
      pendingOutcome: event.outcome,
      declineReason,
      reason,
      auditMetadata: { ...audit, proposedOutcome: event.outcome, ...ruleReasonsOf(current) },
    });
  }
  return makeSuccess(current, event.outcome, event, actor, now, {
    claimedByUserId: null,
    firstReviewerUserId: null,
    pendingOutcome: null,
    declineReason,
    reason,
    auditMetadata: audit,
  });
}
