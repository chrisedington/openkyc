import { describe, expect, it } from 'vitest';
import { consensusReviewReason, DEFAULT_KYC_POLICY, type PolicyConfig } from '../src/index.ts';

const policy = (enabled: boolean, requireConsensus: boolean): PolicyConfig => ({
  ...DEFAULT_KYC_POLICY,
  autoApprove: { ...DEFAULT_KYC_POLICY.autoApprove, enabled, requireConsensus },
});

describe('a policy that approves on its own only when two or more models judge', () => {
  it.each([
    // enabled, requireConsensus, judging models, sent to a person
    [true, true, 0, true],
    [true, true, 1, true],
    [true, true, 2, false],
    [true, true, 3, false],
    [true, false, 0, false],
    [true, false, 1, false],
    [false, true, 0, false],
    [false, true, 1, false],
  ])(
    'approving on its own %s, asking for a consensus %s, with %i judging: to a person %s',
    (enabled, requireConsensus, judgingModels, toAPerson) => {
      const reason = consensusReviewReason(policy(enabled, requireConsensus), judgingModels);
      expect(reason !== null).toBe(toAPerson);
    },
  );

  it('says which policy asked and how many models were set up', () => {
    expect(consensusReviewReason(policy(true, true), 0)).toBe(
      'Policy kyc-standard v1 approves on its own only when 2 or more models judge, and no model is set up to judge.',
    );
    expect(consensusReviewReason(policy(true, true), 1)).toBe(
      'Policy kyc-standard v1 approves on its own only when 2 or more models judge, and only 1 model is set up to judge.',
    );
  });

  it('is off in the starter policies and in a policy saved before the rule existed', () => {
    expect(DEFAULT_KYC_POLICY.autoApprove.requireConsensus).toBe(false);
    const { requireConsensus: _dropped, ...older } = DEFAULT_KYC_POLICY.autoApprove;
    const saved = { ...DEFAULT_KYC_POLICY, autoApprove: older } as unknown as PolicyConfig;
    expect(consensusReviewReason(saved, 0)).toBeNull();
  });
});
