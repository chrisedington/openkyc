import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DECLINE_REASON_COPY,
  DECLINE_REASONS,
  DEFAULT_KYC_POLICY,
  RecordDecisionSchema,
  SANCTIONS_DECLINE_REASON,
  transition,
  type CaseEvent,
  type CaseSnapshot,
  type TransitionActor,
  type TransitionResult,
} from '../src/index.ts';

const now = new Date('2026-12-15T10:00:00Z');
const reviewer: TransitionActor = { kind: 'reviewer', userId: 'u-1', role: 'reviewer' };
const second: TransitionActor = { kind: 'reviewer', userId: 'u-2', role: 'senior_reviewer' };
const api: TransitionActor = { kind: 'api' };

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

const decided = (overrides: Partial<Extract<CaseEvent, { type: 'decided' }>> = {}): CaseEvent => ({
  type: 'decided',
  outcome: 'declined',
  reason: 'The passport photo page was cut off in every upload.',
  riskLevel: 'low',
  ...overrides,
});

const apiDecided = (overrides: Partial<Extract<CaseEvent, { type: 'api_decided' }>> = {}): CaseEvent => ({
  type: 'api_decided',
  outcome: 'declined',
  reason: 'Declined after our own review.',
  decidedBy: 'staff_42',
  apiKeyId: 'key_1',
  riskLevel: 'low',
  possibleMatchCount: 0,
  hasConfirmedSanctions: false,
  screeningFinished: true,
  ...overrides,
});

const codeOf = (res: TransitionResult) => (res.ok ? null : res.code);
const auditOf = (res: TransitionResult) =>
  res.ok ? res.effects.find((e) => e.type === 'append_audit') : undefined;

describe('decline reasons', () => {
  it('give every reason a label, a sentence for the applicant and the cases it fits', () => {
    for (const code of DECLINE_REASONS) {
      const copy = DECLINE_REASON_COPY[code];
      expect(copy.label.length, code).toBeGreaterThan(0);
      expect(copy.forApplicant, code).toMatch(/^[A-Z].*\.$/);
      expect(copy.subjects.length, code).toBeGreaterThan(0);
      // The applicant must never learn about a screening match from the sentence.
      expect(copy.forApplicant.toLowerCase(), code).not.toMatch(/sanction|watchlist|pep|screen/);
    }
    expect(DECLINE_REASON_COPY[SANCTIONS_DECLINE_REASON].subjects).toEqual(['person', 'business']);
  });

  it('are all in the integration guide, each with the sentence the code gives', () => {
    const guide = readFileSync(new URL('../../../docs/integrating.md', import.meta.url), 'utf8');
    for (const code of DECLINE_REASONS) {
      expect(guide, code).toContain(`| \`${code}\` |`);
      expect(guide, code).toContain(`| ${DECLINE_REASON_COPY[code].forApplicant} |`);
    }
  });

  it('refuse a reviewer’s decline that names no reason, and keep the one it names', () => {
    const unnamed = transition(caseIn('in_review'), decided(), reviewer, now);
    expect(codeOf(unnamed)).toBe('missing_decline_reason');

    const named = transition(
      caseIn('in_review'),
      decided({ declineReason: 'DOCUMENT_UNREADABLE' }),
      reviewer,
      now,
    );
    expect(named.ok && named.state).toBe('declined');
    expect(named.ok && named.declineReason).toBe('DOCUMENT_UNREADABLE');
    expect(auditOf(named)).toMatchObject({ metadata: { declineReason: 'DOCUMENT_UNREADABLE' } });
  });

  it('keep no reason with an approval', () => {
    const approved = transition(
      caseIn('in_review'),
      decided({ outcome: 'approved', declineReason: 'DOCUMENT_EXPIRED' }),
      reviewer,
      now,
    );
    expect(approved.ok && approved.state).toBe('approved');
    expect(approved.ok && approved.declineReason).toBeNull();
  });

  it('refuse a decline through the API that names no reason', () => {
    expect(codeOf(transition(caseIn('ready_for_review'), apiDecided(), api, now))).toBe(
      'missing_decline_reason',
    );
    const named = transition(
      caseIn('ready_for_review'),
      apiDecided({ declineReason: 'ACTIVITY_NOT_ACCEPTED' }),
      api,
      now,
    );
    expect(named.ok && named.declineReason).toBe('ACTIVITY_NOT_ACCEPTED');
  });

  it('decline a confirmed sanctions match only with the reason that does not tip the applicant off', () => {
    const sanctioned = { hasConfirmedSanctions: true, riskLevel: 'high' as const };
    expect(
      codeOf(
        transition(
          caseIn('in_review'),
          decided({ ...sanctioned, declineReason: 'DETAILS_MISMATCH' }),
          reviewer,
          now,
        ),
      ),
    ).toBe('sanctions_decline_reason');
    expect(
      codeOf(
        transition(
          caseIn('ready_for_review'),
          apiDecided({ hasConfirmedSanctions: true, declineReason: 'DETAILS_MISMATCH' }),
          api,
          now,
        ),
      ),
    ).toBe('sanctions_decline_reason');

    const held = transition(
      caseIn('in_review'),
      decided({ ...sanctioned, declineReason: SANCTIONS_DECLINE_REASON }),
      { ...reviewer, role: 'senior_reviewer' },
      now,
    );
    expect(held.ok && held.state).toBe('awaiting_second_approval');
    expect(held.ok && held.declineReason).toBe(SANCTIONS_DECLINE_REASON);
  });

  it('hold the reason while a second reviewer looks, keep it if they agree and drop it if not', () => {
    const ruled = caseIn('in_review', { secondApprovalReasons: ['A rule asks for a second reviewer.'] });
    const held = transition(ruled, decided({ declineReason: 'SELFIE_MISMATCH' }), reviewer, now);
    expect(held.ok && held.state).toBe('awaiting_second_approval');
    if (!held.ok) return;
    const waiting = caseIn('awaiting_second_approval', {
      firstReviewerUserId: 'u-1',
      pendingOutcome: held.pendingOutcome,
      declineReason: held.declineReason,
    });

    const agreed = transition(waiting, { type: 'confirmed' }, second, now);
    expect(agreed.ok && agreed.state).toBe('declined');
    expect(agreed.ok && agreed.declineReason).toBe('SELFIE_MISMATCH');

    const disagreed = transition(waiting, { type: 'disagreed', reason: 'The selfie matches.' }, second, now);
    expect(disagreed.ok && disagreed.state).toBe('in_review');
    expect(disagreed.ok && disagreed.declineReason).toBeNull();
  });
});

describe('a decision recorded through the API', () => {
  const base = { reason: 'Declined after our own review.', decidedBy: 'staff_42' };

  it('names a decline reason with a decline, and none with an approval', () => {
    expect(RecordDecisionSchema.safeParse({ ...base, outcome: 'declined' }).success).toBe(false);
    expect(
      RecordDecisionSchema.safeParse({ ...base, outcome: 'declined', declineReason: 'NOT_A_REASON' }).success,
    ).toBe(false);
    expect(
      RecordDecisionSchema.safeParse({ ...base, outcome: 'approved', declineReason: 'DOCUMENT_EXPIRED' })
        .success,
    ).toBe(false);
    expect(
      RecordDecisionSchema.safeParse({ ...base, outcome: 'declined', declineReason: 'DOCUMENT_EXPIRED' })
        .success,
    ).toBe(true);
    expect(RecordDecisionSchema.safeParse({ ...base, outcome: 'approved' }).success).toBe(true);
  });
});
