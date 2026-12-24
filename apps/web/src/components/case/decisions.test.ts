import { describe, expect, it } from 'vitest';
import { closingDecision, proposalOf, type DecisionRow } from './decisions.ts';

let n = 0;
const decision = (over: Partial<DecisionRow>): DecisionRow => ({
  id: `dec_${(n += 1)}`,
  outcome: 'approved',
  stage: 'primary',
  reason: 'Documents all match.',
  actorKind: 'reviewer',
  actorUserId: 'user_first',
  policyVersion: 1,
  createdAt: '2026-03-01T09:00:00.000Z',
  ...over,
});

// As the server sends them: newest first.
const returnedThenDeclined = [
  decision({
    stage: 'second_approval',
    outcome: 'declined',
    reason: 'Second approval confirmed',
    actorUserId: 'user_second',
    createdAt: '2026-03-01T12:00:00.000Z',
  }),
  decision({ outcome: 'declined', reason: 'Ownership is unclear.', createdAt: '2026-03-01T11:00:00.000Z' }),
  decision({
    stage: 'second_approval',
    outcome: 'disagreed',
    reason: 'Please ask for proof of address first.',
    actorUserId: 'user_second',
    createdAt: '2026-03-01T10:00:00.000Z',
  }),
  decision({ reason: 'Documents all match.', createdAt: '2026-03-01T09:00:00.000Z' }),
];

describe('proposalOf', () => {
  it('is the newest first-reviewer decision, not the one that was returned', () => {
    expect(proposalOf(returnedThenDeclined.slice(1))?.reason).toBe('Ownership is unclear.');
  });

  it('does not depend on the order the rows arrive in', () => {
    expect(proposalOf(returnedThenDeclined.slice(1).toReversed())?.reason).toBe('Ownership is unclear.');
  });

  it('is nothing when nobody has decided', () => {
    expect(proposalOf([])).toBeUndefined();
  });
});

describe('closingDecision', () => {
  it('takes the moment and the person from the newest decision', () => {
    const closing = closingDecision(returnedThenDeclined);
    expect(closing?.createdAt).toBe('2026-03-01T12:00:00.000Z');
    expect(closing?.actorUserId).toBe('user_second');
  });

  it('gives the first reviewer’s reason when the second confirmed without one', () => {
    expect(closingDecision(returnedThenDeclined)?.reason).toBe('Ownership is unclear.');
  });

  it('gives the second reviewer’s reason when they wrote one', () => {
    const [confirmation, ...earlier] = returnedThenDeclined;
    const withReason = [{ ...confirmation!, reason: 'Agreed: the register names nobody.' }, ...earlier];
    expect(closingDecision(withReason)?.reason).toBe('Agreed: the register names nobody.');
  });

  it('reads a single decision as it is', () => {
    const only = decision({ stage: 'policy_auto', reason: 'Auto-approved under policy standard v3' });
    expect(closingDecision([only])).toEqual({
      createdAt: only.createdAt,
      reason: 'Auto-approved under policy standard v3',
      actorUserId: 'user_first',
      byPolicy: true,
    });
  });

  it('is nothing for a case nobody decided', () => {
    expect(closingDecision([])).toBeUndefined();
  });
});
