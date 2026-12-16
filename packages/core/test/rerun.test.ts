import { describe, expect, it } from 'vitest';
import { DEFAULT_KYC_POLICY, transition, type CaseSnapshot, type CaseState } from '../src/index.ts';

// Running the checks again: an owner or admin sends a case waiting in the queue back through the
// investigation, with its identity photos read afresh, as for a fresh submission.

const snapshot = (state: CaseState, overrides: Partial<CaseSnapshot> = {}): CaseSnapshot => ({
  id: 'case-rerun',
  tenantId: 'tenant-1',
  state,
  claimedByUserId: null,
  firstReviewerUserId: null,
  pendingOutcome: null,
  declineReason: null,
  incomplete: false,
  policy: DEFAULT_KYC_POLICY,
  secondApprovalReasons: [],
  ...overrides,
});
const now = new Date('2026-12-16T12:00:00.000Z');
const rerun = { type: 'rerun_requested', uploadsAvailable: true } as const;
const admin = { kind: 'reviewer', userId: 'u-admin', role: 'admin' } as const;

describe('running the checks again', () => {
  it('sends a queued case back to be investigated, reading its photos again', () => {
    const result = transition(snapshot('ready_for_review', { incomplete: true }), rerun, admin, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state).toBe('investigating');
    // A run that timed out before is complete again once this one finishes.
    expect(result.incomplete).toBe(false);
    expect(result.effects).toContainEqual({
      type: 'enqueue_job',
      jobType: 'case.investigate',
      caseId: 'case-rerun',
      rerun: true,
    });
    expect(result.effects).toContainEqual({ type: 'cancel_timers', state: 'ready_for_review' });
    expect(
      result.effects.some((e) => e.type === 'schedule_timer' && e.timer === 'investigation_timeout'),
    ).toBe(true);
    // The business hears the case is being processed again, with what started it.
    expect(result.effects).toContainEqual(
      expect.objectContaining({ type: 'emit_webhook', status: 'processing', trigger: 'rerun_requested' }),
    );
    expect(result.effects).toContainEqual(
      expect.objectContaining({
        type: 'append_audit',
        action: 'case.rerun_requested',
        actorUserId: 'u-admin',
      }),
    );
  });

  it('always ends with a person, even when the policy would approve the case on its own', () => {
    const approving = {
      ...DEFAULT_KYC_POLICY,
      autoApprove: { ...DEFAULT_KYC_POLICY.autoApprove, enabled: true, maxRiskLevel: 'medium' as const },
    };
    const completed = (rerun: boolean) =>
      transition(
        snapshot('investigating', { policy: approving }),
        {
          type: 'investigation_completed',
          allChecksPassed: true,
          riskLevel: 'low',
          possibleMatchCount: 0,
          confirmedSanctionsCount: 0,
          reviewReasons: [],
          rerun,
        },
        { kind: 'worker' },
        now,
      );
    // A fresh submission that passes everything is approved under this policy.
    const fresh = completed(false);
    expect(fresh.ok && fresh.state).toBe('approved');
    // A run of the checks again returns to the queue: what reviewers judged, such as a dismissed
    // match, never becomes an approval nobody recorded.
    const rerun = completed(true);
    expect(rerun.ok && rerun.state).toBe('ready_for_review');
    expect(rerun.ok && rerun.effects).toContainEqual(
      expect.objectContaining({
        type: 'append_audit',
        metadata: expect.objectContaining({ autoApproved: false, rerun: true }),
      }),
    );
  });

  it('records a reason when one is given', () => {
    const result = transition(
      snapshot('ready_for_review'),
      { ...rerun, reason: '  Screening was set up after the case arrived ' },
      admin,
      now,
    );
    expect(result.ok && result.effects).toContainEqual(
      expect.objectContaining({
        type: 'append_audit',
        reason: 'Screening was set up after the case arrived',
      }),
    );
  });

  it('is for an owner or admin only', () => {
    for (const role of ['reviewer', 'senior_reviewer', 'viewer'] as const) {
      const result = transition(snapshot('ready_for_review'), rerun, { ...admin, role }, now);
      expect(result.ok ? 'ok' : result.code).toBe('unauthorized_actor');
    }
    expect(transition(snapshot('ready_for_review'), rerun, { ...admin, role: 'owner' }, now).ok).toBe(true);
    for (const kind of ['api', 'worker', 'scheduler', 'operator', 'applicant'] as const) {
      const result = transition(snapshot('ready_for_review'), rerun, { kind }, now);
      expect(result.ok ? 'ok' : result.code).toBe('unauthorized_actor');
    }
  });

  it('refuses once the applicant’s files have been removed', () => {
    const result = transition(
      snapshot('ready_for_review'),
      { ...rerun, uploadsAvailable: false },
      admin,
      now,
    );
    expect(result.ok ? 'ok' : result.code).toBe('guard_failed');
  });

  it('runs only from the queue: not while a reviewer holds the case, and never once decided', () => {
    const states: CaseState[] = [
      'awaiting_applicant',
      'investigating',
      'in_review',
      'awaiting_second_approval',
      'approved',
      'declined',
      'expired',
      'withdrawn',
    ];
    for (const state of states) {
      const result = transition(snapshot(state, { claimedByUserId: 'u-admin' }), rerun, admin, now);
      expect(result.ok, state).toBe(false);
    }
  });
});
