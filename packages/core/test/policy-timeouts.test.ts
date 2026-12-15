import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KYC_POLICY,
  PolicyConfigSchema,
  transition,
  type CaseEvent,
  type CaseSnapshot,
  type PolicyConfig,
  type TransitionActor,
} from '../src/index.ts';

// Each timeout sets a timer on a case. A timer must land on a real date, or the move that sets it
// fails and the case cannot leave its state; and a case should not wait months for a person.

const LIMITS = {
  applicantHours: 2160,
  investigationMinutes: 1440,
  claimLeaseMinutes: 1440,
  reviewSlaHours: 720,
  secondApprovalSlaHours: 720,
} as const;

const withTimeouts = (timeouts: Partial<PolicyConfig['timeouts']>) => ({
  ...DEFAULT_KYC_POLICY,
  timeouts: { ...DEFAULT_KYC_POLICY.timeouts, ...timeouts },
});

const reviewer: TransitionActor = { kind: 'reviewer', userId: 'usr-1', role: 'admin' };

describe('policy timeouts', () => {
  it.each(Object.entries(LIMITS))('accepts %s up to %i and refuses more, or less than 1', (field, max) => {
    expect(PolicyConfigSchema.safeParse(withTimeouts({ [field]: max })).success).toBe(true);
    const over = PolicyConfigSchema.safeParse(withTimeouts({ [field]: max + 1 }));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]?.message).toContain(`At most ${max}`);
    expect(
      PolicyConfigSchema.safeParse(withTimeouts({ [field]: Number.NaN })).error?.issues[0]?.message,
    ).toBe('Enter a number.');
    expect(PolicyConfigSchema.safeParse(withTimeouts({ [field]: 0 })).error?.issues[0]?.message).toMatch(
      /^At least 1 (hour|minute)\.$/,
    );
    expect(PolicyConfigSchema.safeParse(withTimeouts({ [field]: 1e12 })).success).toBe(false);
  });

  it('sets every timer on a real date at the longest timeouts allowed', () => {
    const policy = PolicyConfigSchema.parse(withTimeouts(LIMITS));
    const now = new Date('2026-12-15T12:00:00.000Z');
    const current: CaseSnapshot = {
      id: 'case-1',
      tenantId: 'tenant-1',
      state: 'in_review',
      claimedByUserId: 'usr-1',
      firstReviewerUserId: null,
      pendingOutcome: null,
      declineReason: null,
      incomplete: false,
      policy,
      secondApprovalReasons: [],
    };
    const steps: Array<[CaseEvent, TransitionActor, string]> = [
      [{ type: 'information_requested', reason: 'Send a clearer photo.' }, reviewer, 'applicant_timeout'],
      [
        { type: 'applicant_submitted', requiredInputsPresent: true },
        { kind: 'applicant' },
        'investigation_timeout',
      ],
      [
        {
          type: 'investigation_completed',
          allChecksPassed: false,
          riskLevel: 'high',
          possibleMatchCount: 0,
          confirmedSanctionsCount: 0,
          reviewReasons: [],
        },
        { kind: 'worker' },
        'review_sla',
      ],
      [{ type: 'claimed' }, reviewer, 'claim_lease'],
      [
        { type: 'decided', outcome: 'approved', reason: 'Checked by hand.', riskLevel: 'high' },
        reviewer,
        'second_approval_sla',
      ],
    ];
    for (const [event, actor, timer] of steps) {
      const res = transition(current, event, actor, now);
      if (!res.ok) throw new Error(`${event.type}: ${res.message}`);
      const set = res.effects.find((e) => e.type === 'schedule_timer');
      expect(set).toMatchObject({ timer });
      if (set?.type === 'schedule_timer') expect(Number.isNaN(Date.parse(set.runAtIso))).toBe(false);
      Object.assign(current, {
        state: res.state,
        claimedByUserId: res.claimedByUserId ?? null,
        firstReviewerUserId: res.firstReviewerUserId ?? current.firstReviewerUserId,
      });
    }
    expect(current.state).toBe('awaiting_second_approval');
  });
});
