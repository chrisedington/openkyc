import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KYC_POLICY,
  transition,
  type CaseEvent,
  type CaseSnapshot,
  type TransitionActor,
} from '../src/index.ts';

const now = new Date('2026-12-15T10:00:00Z');
const reviewer: TransitionActor = { kind: 'reviewer', userId: 'u-1', role: 'reviewer' };
const EDD = 'The applicant declared a public role: enhanced due diligence.';

const caseIn = (state: CaseSnapshot['state'], overrides: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
  id: 'case-1',
  tenantId: 'tenant-1',
  state,
  claimedByUserId: state === 'in_review' ? 'u-1' : null,
  firstReviewerUserId: null,
  pendingOutcome: null,
  declineReason: null,
  incomplete: false,
  policy: { ...DEFAULT_KYC_POLICY, apiDecisions: { enabled: true, allowApprove: true } },
  secondApprovalReasons: [],
  ...overrides,
});

const clean = (reviewReasons: string[]): CaseEvent => ({
  type: 'investigation_completed',
  allChecksPassed: true,
  riskLevel: 'low',
  possibleMatchCount: 0,
  confirmedSanctionsCount: 0,
  reviewReasons,
});

const auditOf = (res: ReturnType<typeof transition>) =>
  res.ok ? res.effects.find((e) => e.type === 'append_audit') : undefined;

describe('rules in a flow or questionnaire', () => {
  it('keep a clean, low-risk case from approving itself when one sends it to a person', () => {
    const passed = transition(caseIn('investigating'), clean([]), { kind: 'worker' }, now);
    expect(passed.ok && passed.state).toBe('approved');

    const routed = transition(
      caseIn('investigating'),
      clean(['Applicant lives in a country we review']),
      { kind: 'worker' },
      now,
    );
    expect(routed.ok && routed.state).toBe('ready_for_review');
    expect(auditOf(routed)).toMatchObject({
      metadata: { autoApproved: false, reviewReasons: ['Applicant lives in a country we review'] },
    });
  });

  it('send a reviewer’s approval or decline to a second reviewer, with the rule’s reason', () => {
    const ruled = caseIn('in_review', { secondApprovalReasons: [EDD] });
    for (const outcome of ['approved', 'declined'] as const) {
      const res = transition(
        ruled,
        {
          type: 'decided',
          outcome,
          reason: 'Checked every document.',
          riskLevel: 'low',
          ...(outcome === 'declined' ? { declineReason: 'DETAILS_MISMATCH' as const } : {}),
        },
        reviewer,
        now,
      );
      expect(res.ok && res.state).toBe('awaiting_second_approval');
      expect(res.ok && res.pendingOutcome).toBe(outcome);
      expect(auditOf(res)).toMatchObject({ metadata: { secondApprovalReasons: [EDD] } });
    }

    const unruled = transition(
      caseIn('in_review'),
      { type: 'decided', outcome: 'approved', reason: 'Checked every document.', riskLevel: 'low' },
      reviewer,
      now,
    );
    expect(unruled.ok && unruled.state).toBe('approved');
  });

  it('send a decision recorded through the API to a second reviewer too', () => {
    const res = transition(
      caseIn('ready_for_review', { secondApprovalReasons: [EDD] }),
      {
        type: 'api_decided',
        outcome: 'approved',
        reason: 'Approved after our own review.',
        decidedBy: 'staff_42',
        apiKeyId: 'key_1',
        riskLevel: 'low',
        possibleMatchCount: 0,
        hasConfirmedSanctions: false,
        screeningFinished: true,
      },
      { kind: 'api' },
      now,
    );
    expect(res.ok && res.state).toBe('awaiting_second_approval');
    expect(auditOf(res)).toMatchObject({ metadata: { secondApprovalReasons: [EDD] } });
  });
});
