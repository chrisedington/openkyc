import { describe, expect, it } from 'vitest';
import {
  crossCheckMrzAgainstProfile,
  DEFAULT_KYB_POLICY,
  DEFAULT_KYC_POLICY,
  FINAL_CASE_STATES,
  ICAO_SPECIMEN_MRZ_TD3,
  transition,
  validateMrz,
  validateRecommendationCitations,
  type CaseSnapshot,
} from '../src/index.ts';

function makeCase(overrides: Partial<CaseSnapshot> = {}): CaseSnapshot {
  return {
    id: 'case-1',
    tenantId: 'tenant-1',
    state: 'awaiting_applicant',
    claimedByUserId: null,
    firstReviewerUserId: null,
    pendingOutcome: null,
    declineReason: null,
    incomplete: false,
    policy: DEFAULT_KYC_POLICY,
    secondApprovalReasons: [],
    ...overrides,
  };
}

const webhooksOf = (res: ReturnType<typeof transition>) =>
  res.ok ? res.effects.filter((e) => e.type === 'emit_webhook') : [];

describe('Case lifecycle state machine', () => {
  const now = new Date('2026-12-14T12:00:00.000Z');

  it('moves awaiting_applicant -> investigating on applicant submission with required inputs', () => {
    const res = transition(
      makeCase(),
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
      now,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state).toBe('investigating');
    expect(res.effects.some((e) => e.type === 'enqueue_job' && e.jobType === 'case.investigate')).toBe(true);
    expect(res.effects.some((e) => e.type === 'schedule_timer' && e.timer === 'investigation_timeout')).toBe(
      true,
    );
    expect(res.effects.some((e) => e.type === 'append_audit')).toBe(true);
  });

  it('refuses submission when required inputs are missing', () => {
    const res = transition(
      makeCase(),
      { type: 'applicant_submitted', requiredInputsPresent: false },
      { kind: 'applicant' },
      now,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('guard_failed');
  });

  it('expires awaiting_applicant on applicant_timed_out by scheduler', () => {
    const res = transition(makeCase(), { type: 'applicant_timed_out' }, { kind: 'scheduler' }, now);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.state).toBe('expired');
  });

  it('auto-approves only when policy permits, risk is low, all checks passed, and zero matches exist', () => {
    const okRes = transition(
      makeCase({ state: 'investigating', policy: DEFAULT_KYC_POLICY }),
      {
        type: 'investigation_completed',
        allChecksPassed: true,
        riskLevel: 'low',
        possibleMatchCount: 0,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
      now,
    );
    expect(okRes.ok && okRes.state).toBe('approved');

    const withMatch = transition(
      makeCase({ state: 'investigating', policy: DEFAULT_KYC_POLICY }),
      {
        type: 'investigation_completed',
        allChecksPassed: true,
        riskLevel: 'low',
        possibleMatchCount: 1,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
      now,
    );
    expect(withMatch.ok && withMatch.state).toBe('ready_for_review');

    const kybNoAuto = transition(
      makeCase({ state: 'investigating', policy: DEFAULT_KYB_POLICY }),
      {
        type: 'investigation_completed',
        allChecksPassed: true,
        riskLevel: 'low',
        possibleMatchCount: 0,
        confirmedSanctionsCount: 0,
        reviewReasons: [],
      },
      { kind: 'worker' },
      now,
    );
    expect(kybNoAuto.ok && kybNoAuto.state).toBe('ready_for_review');
  });

  it('flags incomplete and alerts queue owner on investigation_timed_out', () => {
    const res = transition(
      makeCase({ state: 'investigating' }),
      { type: 'investigation_timed_out' },
      { kind: 'scheduler' },
      now,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state).toBe('ready_for_review');
    expect(res.incomplete).toBe(true);
    expect(res.effects.some((e) => e.type === 'alert_queue_owner')).toBe(true);
  });

  it('handles claim, release, claim expiry, RFI, and human decisions with written reasons', () => {
    const claimed = transition(
      makeCase({ state: 'ready_for_review' }),
      { type: 'claimed' },
      { kind: 'reviewer', userId: 'u-1', role: 'reviewer' },
      now,
    );
    expect(claimed.ok && claimed.state).toBe('in_review');

    const viewerClaim = transition(
      makeCase({ state: 'ready_for_review' }),
      { type: 'claimed' },
      { kind: 'reviewer', userId: 'u-v', role: 'viewer' },
      now,
    );
    expect(viewerClaim.ok).toBe(false);

    const noReason = transition(
      makeCase({ state: 'in_review', claimedByUserId: 'u-1' }),
      { type: 'decided', outcome: 'declined', reason: '' },
      { kind: 'reviewer', userId: 'u-1', role: 'reviewer' },
      now,
    );
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) expect(noReason.code).toBe('missing_reason');

    const lowRiskApprove = transition(
      makeCase({ state: 'in_review', claimedByUserId: 'u-1' }),
      {
        type: 'decided',
        outcome: 'approved',
        reason: 'All documents and checks verified cleanly.',
        riskLevel: 'low',
      },
      { kind: 'reviewer', userId: 'u-1', role: 'reviewer' },
      now,
    );
    expect(lowRiskApprove.ok && lowRiskApprove.state).toBe('approved');

    const rfi = transition(
      makeCase({ state: 'in_review', claimedByUserId: 'u-1' }),
      {
        type: 'information_requested',
        reason: 'Utility bill is older than 90 days.',
        requestedSteps: ['proof_of_address'],
      },
      { kind: 'reviewer', userId: 'u-1', role: 'reviewer' },
      now,
    );
    expect(rfi.ok && rfi.state).toBe('awaiting_applicant');
  });

  it('reserves a claimed case for the reviewer who holds it', () => {
    const current = makeCase({ state: 'in_review', claimedByUserId: 'u-1' });
    const other = { kind: 'reviewer', userId: 'u-2', role: 'reviewer' } as const;
    for (const event of [
      { type: 'released' },
      { type: 'information_requested', reason: 'Need a clearer specimen.' },
      { type: 'decided', outcome: 'approved', reason: 'Specimen checks complete.' },
    ] as const) {
      const denied = transition(current, event, other, now);
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.code).toBe('claimed_by_reviewer');
    }
    const released = transition(
      current,
      { type: 'released' },
      { kind: 'reviewer', userId: 'u-1', role: 'reviewer' },
      now,
    );
    expect(released.ok && released.state).toBe('ready_for_review');
  });

  it('lets any reviewer take on a case that nobody holds', () => {
    // A second approver disagreed with a decision made through the API: there is no first reviewer.
    const disagreed = transition(
      makeCase({ state: 'awaiting_second_approval', firstReviewerUserId: null, pendingOutcome: 'approved' }),
      { type: 'disagreed', reason: 'The specimen address does not match the register.' },
      { kind: 'reviewer', userId: 'u-2', role: 'senior_reviewer' },
      now,
    );
    expect(disagreed.ok && disagreed.state).toBe('in_review');
    if (!disagreed.ok) return;
    expect(disagreed.claimedByUserId).toBeNull();
    const asked = transition(
      makeCase({ state: 'in_review', claimedByUserId: disagreed.claimedByUserId }),
      { type: 'information_requested', reason: 'Need a clearer specimen.' },
      { kind: 'reviewer', userId: 'u-3', role: 'reviewer' },
      now,
    );
    expect(asked.ok && asked.state).toBe('awaiting_applicant');
  });

  it('enforces four-eyes second approval by a different senior reviewer', () => {
    const first = transition(
      makeCase({ state: 'in_review', claimedByUserId: 'u-1' }),
      {
        type: 'decided',
        outcome: 'declined',
        reason: 'Confirmed sanctions match on applicant.',
        declineReason: 'REQUIREMENTS_NOT_MET',
        riskLevel: 'high',
        hasConfirmedSanctions: true,
      },
      { kind: 'reviewer', userId: 'u-1', role: 'senior_reviewer' },
      now,
    );
    expect(first.ok && first.state).toBe('awaiting_second_approval');
    if (!first.ok) return;

    const samePerson = transition(
      makeCase({
        state: 'awaiting_second_approval',
        firstReviewerUserId: 'u-1',
        pendingOutcome: 'declined',
      }),
      { type: 'confirmed' },
      { kind: 'reviewer', userId: 'u-1', role: 'senior_reviewer' },
      now,
    );
    expect(samePerson.ok).toBe(false);
    if (!samePerson.ok) expect(samePerson.code).toBe('same_reviewer');

    const disagreed = transition(
      makeCase({
        state: 'awaiting_second_approval',
        firstReviewerUserId: 'u-1',
        pendingOutcome: 'declined',
      }),
      { type: 'disagreed', reason: 'Birth year mismatch suggests false positive; re-verify passport.' },
      { kind: 'reviewer', userId: 'u-2', role: 'admin' },
      now,
    );
    expect(disagreed.ok && disagreed.state).toBe('in_review');

    const confirmed = transition(
      makeCase({
        state: 'awaiting_second_approval',
        firstReviewerUserId: 'u-1',
        pendingOutcome: 'declined',
      }),
      { type: 'confirmed', reason: 'Verified secondary identifier match.' },
      { kind: 'reviewer', userId: 'u-2', role: 'senior_reviewer' },
      now,
    );
    expect(confirmed.ok && confirmed.state).toBe('declined');
  });

  it('refuses any transition out of final states and allows withdrawal from any non-final state', () => {
    for (const finalState of FINAL_CASE_STATES) {
      const res = transition(
        makeCase({ state: finalState }),
        { type: 'withdrawn', reason: 'Attempt to modify final state' },
        { kind: 'operator', userId: 'u-1', role: 'owner' },
        now,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe('final_state');
    }

    const withdrawn = transition(
      makeCase({ state: 'investigating' }),
      { type: 'withdrawn', reason: 'Duplicate onboarding request cancelled by operator.' },
      { kind: 'operator', userId: 'u-1', role: 'admin' },
      now,
    );
    expect(withdrawn.ok && withdrawn.state).toBe('withdrawn');
  });

  it('tells webhooks only about changes to the public status', () => {
    const reviewer = { kind: 'reviewer' as const, userId: 'u-1', role: 'reviewer' as const };

    const claimed = transition(makeCase({ state: 'ready_for_review' }), { type: 'claimed' }, reviewer, now);
    expect(webhooksOf(claimed)).toEqual([]);

    const submitted = transition(
      makeCase(),
      { type: 'applicant_submitted', requiredInputsPresent: true },
      { kind: 'applicant' },
      now,
    );
    expect(webhooksOf(submitted)).toEqual([
      expect.objectContaining({
        event: 'case.status_changed',
        previousStatus: 'awaiting_applicant',
        status: 'processing',
        previousState: 'awaiting_applicant',
        newState: 'investigating',
      }),
    ]);

    const declined = transition(
      makeCase({ state: 'in_review', claimedByUserId: reviewer.userId }),
      {
        type: 'decided',
        outcome: 'declined',
        reason: 'Document does not belong to the applicant.',
        declineReason: 'DOCUMENT_NOT_GENUINE',
      },
      reviewer,
      now,
    );
    expect(webhooksOf(declined)).toEqual([
      expect.objectContaining({ previousStatus: 'in_review', status: 'declined' }),
    ]);
  });
});

describe('ICAO 9303 MRZ validation', () => {
  it('validates the ICAO specimen passport (Utopia, Eriksson Anna Maria)', () => {
    const res = validateMrz([...ICAO_SPECIMEN_MRZ_TD3], new Date('2026-12-14T00:00:00Z'));
    expect(res.format).toBe('TD3');
    expect(res.issuingState).toBe('UTO');
    expect(res.lastName).toBe('ERIKSSON');
    expect(res.firstName).toBe('ANNA MARIA');
    expect(res.birthDate).toBe('1974-08-12');
    expect(res.expirationDate).toBe('2030-04-15');
    expect(res.isExpired).toBe(false);
    // The personal number field, where some issuers print the holder's national ID number.
    expect(res.optionalData).toEqual(['ZE184226B']);

    const cross = crossCheckMrzAgainstProfile(res, {
      fullName: 'Anna Maria Eriksson',
      dateOfBirth: '1974-08-12',
      nationality: 'UTO',
    });
    expect(cross.matched).toBe(true);
  });

  it('flags corrupted check digits and profile mismatches', () => {
    const corrupted = [
      ICAO_SPECIMEN_MRZ_TD3[0],
      ICAO_SPECIMEN_MRZ_TD3[1].replace('L898902C36', 'L898902C39'),
    ];
    const res = validateMrz(corrupted, new Date('2026-12-14T00:00:00Z'));
    expect(res.valid).toBe(false);
    expect(res.warnings.length).toBeGreaterThan(0);

    const mismatch = crossCheckMrzAgainstProfile(res, {
      fullName: 'Different Person',
      dateOfBirth: '1990-01-01',
    });
    expect(mismatch.matched).toBe(false);
    expect(mismatch.mismatches.length).toBe(2);
    expect(mismatch.mismatchedFields).toEqual(['fullName', 'dateOfBirth']);
    // Every field compared is listed for the reviewer, with both sides.
    expect(mismatch.comparisons).toEqual([
      expect.objectContaining({ field: 'fullName', inApplication: 'Different Person', matches: false }),
      expect.objectContaining({ field: 'dateOfBirth', inApplication: '1990-01-01', matches: false }),
    ]);
  });

  it('does not accept a different surname when both given names match', () => {
    const res = validateMrz([...ICAO_SPECIMEN_MRZ_TD3], new Date('2026-12-14T00:00:00Z'));
    expect(crossCheckMrzAgainstProfile(res, { fullName: 'Anna Maria Smith' }).mismatchedFields).toEqual([
      'fullName',
    ]);
    expect(crossCheckMrzAgainstProfile(res, { fullName: 'Eriksson Anna Maria' }).matched).toBe(true);
  });

  it('compares the issuing country the application expects with the MRZ', () => {
    const res = validateMrz([...ICAO_SPECIMEN_MRZ_TD3], new Date('2026-12-14T00:00:00Z'));
    const declared = { fullName: 'Anna Maria Eriksson', dateOfBirth: '1974-08-12' };
    expect(crossCheckMrzAgainstProfile(res, { ...declared, idCountry: 'UTO' })).toMatchObject({
      matched: true,
      mismatchedFields: [],
      comparisons: [
        {
          field: 'fullName',
          inApplication: 'Anna Maria Eriksson',
          onDocument: 'ANNA MARIA ERIKSSON',
          matches: true,
        },
        { field: 'dateOfBirth', inApplication: '1974-08-12', onDocument: '1974-08-12', matches: true },
        { field: 'idCountry', inApplication: 'UTO', onDocument: 'UTO', matches: true },
      ],
    });
    const other = crossCheckMrzAgainstProfile(res, { ...declared, idCountry: 'NLD' });
    expect(other.matched).toBe(false);
    expect(other.mismatchedFields).toEqual(['idCountry']);
    expect(other.mismatches[0]).toMatch(/NLD.*UTO/);
    // Germany writes its code as a single letter in the MRZ.
    expect(crossCheckMrzAgainstProfile({ ...res, issuingState: 'D' }, { idCountry: 'DEU' }).matched).toBe(
      true,
    );
  });

  it('finds the ID number given in the document number or the optional data', () => {
    const res = validateMrz([...ICAO_SPECIMEN_MRZ_TD3], new Date('2026-12-14T00:00:00Z'));
    for (const idNumber of ['L898902C3', 'ze 184226b']) {
      expect(crossCheckMrzAgainstProfile(res, { idNumber }).matched).toBe(true);
    }
    expect(crossCheckMrzAgainstProfile(res, { idNumber: 'X1234567' }).mismatchedFields).toEqual(['idNumber']);
  });
});

describe('Citations validator', () => {
  it('accepts claims backed by stored evidence and strips unresolved claims', () => {
    const result = validateRecommendationCitations(
      {
        proposedAction: 'approve',
        headline: 'Approve after review',
        riskLevel: 'low',
        riskScore: 10,
        claims: [
          {
            text: 'Registry active and matches certificate.',
            evidenceIds: ['ev-1', 'ev-2'],
            tone: 'positive',
          },
          { text: 'Unsupported speculation without source.', evidenceIds: ['ev-999'], tone: 'warning' },
        ],
        policyNotes: [],
        modelId: 'deterministic',
        promptVersion: 'v1',
      },
      [{ id: 'ev-1' }, { id: 'ev-2' }],
    );

    expect(result.valid).toBe(false);
    expect(result.recommendation.claims).toHaveLength(1);
    expect(result.rejectedClaims).toHaveLength(1);
  });
});
