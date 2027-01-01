import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KYC_POLICY,
  screeningFinished,
  transition,
  type CaseEvent,
  type CaseSnapshot,
  type PolicyConfig,
  type TransitionActor,
} from '../src/index.ts';

const now = new Date('2026-12-14T10:00:00Z');
const api: TransitionActor = { kind: 'api' };

const policy = (apiDecisions?: PolicyConfig['apiDecisions'], overrides: Partial<PolicyConfig> = {}) => ({
  ...DEFAULT_KYC_POLICY,
  ...overrides,
  apiDecisions,
});

const inQueue = (p: PolicyConfig, overrides: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
  id: 'case-1',
  tenantId: 'tenant-1',
  state: 'ready_for_review',
  claimedByUserId: null,
  firstReviewerUserId: null,
  pendingOutcome: null,
  declineReason: null,
  incomplete: false,
  policy: p,
  secondApprovalReasons: [],
  ...overrides,
});

const decision = (overrides: Partial<Extract<CaseEvent, { type: 'api_decided' }>> = {}): CaseEvent => ({
  type: 'api_decided',
  outcome: 'declined',
  reason: 'Declined after our own risk review.',
  ...(overrides.outcome === 'approved' ? {} : { declineReason: 'REQUIREMENTS_NOT_MET' as const }),
  decidedBy: 'staff_42',
  apiKeyId: 'key_1',
  riskLevel: 'low',
  possibleMatchCount: 0,
  hasConfirmedSanctions: false,
  screeningFinished: true,
  ...overrides,
});

const screen = (status: 'passed' | 'review', reasonCodes: string[] = []) => ({
  kind: 'sanctions_pep',
  status,
  reasonCodes,
});

const codeOf = (res: ReturnType<typeof transition>) => (res.ok ? res.state : res.code);

describe('decisions recorded through the API', () => {
  const declinesOnly = policy({ enabled: true, allowApprove: false });
  const both = policy({ enabled: true, allowApprove: true });

  it('are refused unless the policy allows them', () => {
    expect(codeOf(transition(inQueue(policy()), decision(), api, now))).toBe('api_decisions_off');
    expect(
      codeOf(transition(inQueue(policy({ enabled: false, allowApprove: true })), decision(), api, now)),
    ).toBe('api_decisions_off');
  });

  it('decline a queued case for a named person, and keep who it was', () => {
    const res = transition(inQueue(declinesOnly), decision(), api, now);
    expect(res.ok && res.state).toBe('declined');
    const audit = res.ok ? res.effects.find((e) => e.type === 'append_audit') : undefined;
    expect(audit).toMatchObject({
      action: 'case.api_decided',
      actorKind: 'api',
      metadata: { decidedBy: 'staff_42', apiKeyId: 'key_1', outcome: 'declined' },
    });
  });

  it('approve only where the policy allows approving too', () => {
    const approve = decision({ outcome: 'approved' });
    expect(codeOf(transition(inQueue(declinesOnly), approve, api, now))).toBe('api_approvals_off');
    expect(codeOf(transition(inQueue(both), approve, api, now))).toBe('approved');
  });

  it('never approve over a sanctions match or an unresolved screening match', () => {
    expect(
      codeOf(
        transition(inQueue(both), decision({ outcome: 'approved', hasConfirmedSanctions: true }), api, now),
      ),
    ).toBe('confirmed_sanctions');
    expect(
      codeOf(transition(inQueue(both), decision({ outcome: 'approved', possibleMatchCount: 2 }), api, now)),
    ).toBe('screening_unresolved');
  });

  it('never approve a case whose investigation or screening did not finish', () => {
    const approve = decision({ outcome: 'approved' });
    expect(codeOf(transition(inQueue(both, { incomplete: true }), approve, api, now))).toBe(
      'investigation_incomplete',
    );
    expect(
      codeOf(
        transition(inQueue(both), decision({ outcome: 'approved', screeningFinished: false }), api, now),
      ),
    ).toBe('screening_not_finished');
    // A decline is always the cautious direction.
    expect(codeOf(transition(inQueue(both, { incomplete: true }), decision(), api, now))).toBe('declined');
  });

  it('count screening as finished only when it ran for every name', () => {
    expect(screeningFinished([])).toBe(false);
    expect(screeningFinished([{ kind: 'id_document', status: 'passed', reasonCodes: [] }])).toBe(false);
    expect(screeningFinished([screen('passed')])).toBe(true);
    expect(screeningFinished([screen('review', ['POSSIBLE_PEP_MATCH'])])).toBe(true);
    expect(screeningFinished([screen('review', ['PROVIDER_NOT_CONFIGURED'])])).toBe(false);
    expect(screeningFinished([screen('review', ['NO_NAME_TO_SCREEN'])])).toBe(false);
    expect(screeningFinished([screen('review', ['SCREENING_CREDITS_EXHAUSTED'])])).toBe(false);
    // Older runs could be marked passed when the last known match was dismissed.
    expect(screeningFinished([screen('passed', ['PROVIDER_UNREACHABLE', 'POSSIBLE_PEP_MATCH'])])).toBe(false);
    expect(screeningFinished([screen('review', ['PROVIDER_UNREACHABLE', 'POSSIBLE_SANCTIONS_MATCH'])])).toBe(
      false,
    );
    expect(screeningFinished([screen('passed'), screen('review')])).toBe(false);
  });

  it('need a person and a reason', () => {
    expect(codeOf(transition(inQueue(both), decision({ decidedBy: '  ' }), api, now))).toBe(
      'missing_decider',
    );
    expect(codeOf(transition(inQueue(both), decision({ reason: '' }), api, now))).toBe('missing_reason');
  });

  it('wait for a second approver when the policy asks for one', () => {
    const strict = policy(
      { enabled: true, allowApprove: false },
      { secondApproval: { ...DEFAULT_KYC_POLICY.secondApproval, requiredOnDecline: true } },
    );
    const res = transition(inQueue(strict), decision(), api, now);
    expect(res.ok && res.state).toBe('awaiting_second_approval');
    expect(res.ok && res.pendingOutcome).toBe('declined');
    expect(res.ok && res.effects.some((e) => e.type === 'emit_webhook')).toBe(false);
  });

  it('leave a case a reviewer has open, and anything not in the queue, alone', () => {
    expect(
      codeOf(transition(inQueue(both, { state: 'in_review', claimedByUserId: 'u-1' }), decision(), api, now)),
    ).toBe('claimed_by_reviewer');
    expect(codeOf(transition(inQueue(both, { state: 'awaiting_applicant' }), decision(), api, now))).toBe(
      'invalid_transition',
    );
    expect(codeOf(transition(inQueue(both, { state: 'approved' }), decision(), api, now))).toBe(
      'final_state',
    );
  });

  it('come only from an API key', () => {
    const reviewer: TransitionActor = { kind: 'reviewer', userId: 'u-1', role: 'admin' };
    expect(codeOf(transition(inQueue(both), decision(), reviewer, now))).toBe('unauthorized_actor');
  });
});
