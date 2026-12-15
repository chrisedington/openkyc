import { describe, expect, it } from 'vitest';
import {
  ConsensusDecisionAdapter,
  DeterministicDecisionAdapter,
  UnavailableDecisionAdapter,
  type DecisionModelAdapter,
} from '@openkyc/adapters';
import { investigate, mediaJudge } from './decision-fixtures.ts';

// A policy can ask for two or more judging models before it approves a case on its own. The case is
// one every set-up below finds clean, so only the number of models decides.

const SET_UPS: ReadonlyArray<readonly [string, () => DecisionModelAdapter, boolean]> = [
  ['the built-in rules', () => new DeterministicDecisionAdapter(), false],
  ['one model', () => mediaJudge('judge:one', 0.1), false],
  [
    'two models',
    () => new ConsensusDecisionAdapter([mediaJudge('judge:a', 0.1), mediaJudge('judge:b', 0.2)]),
    true,
  ],
];

// One model that answers and one set up without a usable key: the second cannot be asked, so it must
// not make up the two the policy asks for.
const oneOfTwoAskable = () =>
  new ConsensusDecisionAdapter([
    mediaJudge('judge:a', 0.1),
    new UnavailableDecisionAdapter('judge:no-key', 'it has no usable API key'),
  ]);

describe('a policy that approves on its own only when two or more models judge', () => {
  it.each(SET_UPS)(
    'with %s judging, approves on its own only with two or more',
    async (_, setUp, approves) => {
      const output = await investigate(setUp(), { requireConsensus: true });
      expect(output.eligibleForAutoApprove).toBe(approves);
      const reasons = output.reviewReasons.filter((r) => r.includes('or more models judge'));
      expect(reasons).toHaveLength(approves ? 0 : 1);
      if (!approves) expect(output.recommendation.policyNotes).toContain(reasons[0]);
    },
  );

  it('does not count a model that cannot be asked, even on a case with nothing for it to judge', async () => {
    const output = await investigate(oneOfTwoAskable(), { requireConsensus: true });
    expect(output.eligibleForAutoApprove).toBe(false);
    expect(output.reviewReasons).toContain(
      'Policy kyc-standard v1 approves on its own only when 2 or more models judge, and only 1 can.',
    );
  });

  it.each(SET_UPS)(
    'with %s judging and the rule off, approves the same case on its own',
    async (_, setUp) => {
      const output = await investigate(setUp());
      expect(output.eligibleForAutoApprove).toBe(true);
      expect(output.reviewReasons).toEqual([]);
    },
  );
});
