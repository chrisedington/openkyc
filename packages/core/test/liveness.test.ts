import { describe, expect, it } from 'vitest';
import {
  advanceLiveness,
  failLiveness,
  LIVENESS_LIMITS,
  livenessStepSettled,
  markLivenessUnavailable,
  startLiveness,
  type LivenessFrame,
  type LivenessProgress,
  type LivenessStepResult,
} from '../src/liveness.ts';
import { DEFAULT_KYB_POLICY, DEFAULT_KYC_POLICY } from '../src/policy.ts';

const T0 = 1_000_000;

it('requires human review of built-in liveness in both starter policies', () => {
  expect(DEFAULT_KYC_POLICY.autoApprove.trustBuiltInLiveness).toBe(false);
  expect(DEFAULT_KYB_POLICY.autoApprove.trustBuiltInLiveness).toBe(false);
});

const face = (yaw: number, at: number, extra: Partial<LivenessFrame> = {}): LivenessFrame => ({
  faces: 1,
  yaw,
  size: 0.4,
  at,
  ...extra,
});

/** Feeds frames 350 ms apart and returns every result. */
function run(start: LivenessProgress, yaws: number[], from = T0): LivenessStepResult[] {
  const results: LivenessStepResult[] = [];
  let progress = start;
  yaws.forEach((yaw, i) => {
    const r = advanceLiveness(progress, face(yaw, from + i * 350));
    results.push(r);
    progress = r.progress;
  });
  return results;
}

const leftFirst = () => startLiveness(T0, () => 0.1);

describe('liveness challenge', () => {
  it('starts with center, then both sides in a random order', () => {
    expect(startLiveness(T0, () => 0.1).steps).toEqual(['center', 'left', 'right']);
    expect(startLiveness(T0, () => 0.9).steps).toEqual(['center', 'right', 'left']);
  });

  it('passes a person who looks straight, then turns left, then right', () => {
    const results = run(leftFirst(), [0, 0.02, 0.05, 0.15, 0.3, 0.1, -0.1, -0.3]);
    expect(results.map((r) => r.acceptedPose).filter(Boolean)).toEqual(['center', 'left', 'right']);
    expect(results.at(-1)?.progress.state).toBe('passed');
    expect(results.at(-1)?.hint).toBe('done');
  });

  it('does not accept a turn in the wrong direction', () => {
    const results = run(leftFirst(), [0, 0, 0, -0.1, -0.3, -0.4]);
    expect(results.at(-1)?.progress.stepIndex).toBe(1);
    expect(results.at(-1)?.hint).toBe('turn_left');
  });

  it('does not accept a jump straight to the pose without a turn between', () => {
    const progress = run(leftFirst(), [0, 0])[1]!.progress;
    const jump = advanceLiveness(progress, face(0.4, T0 + 5_000));
    expect(jump.acceptedPose).toBeUndefined();
    const again = advanceLiveness(jump.progress, face(0.4, T0 + 5_350));
    expect(again.acceptedPose).toBeUndefined();
  });

  it('restarts the turn when frames stop arriving', () => {
    const progress = run(leftFirst(), [0, 0, 0.05, 0.15])[3]!.progress;
    expect(progress.trail).toHaveLength(2);
    const late = advanceLiveness(progress, face(0.3, T0 + 1050 + LIVENESS_LIMITS.maxGapMs + 1));
    expect(late.acceptedPose).toBeUndefined();
    expect(late.progress.trail).toHaveLength(1);
  });

  it('breaks the run on a missing face, a second face or a face too far away', () => {
    const progress = run(leftFirst(), [0, 0, 0.05])[2]!.progress;
    expect(advanceLiveness(progress, face(0.1, T0 + 1100, { faces: 0, yaw: null, size: null })).hint).toBe(
      'no_face',
    );
    expect(advanceLiveness(progress, face(0.1, T0 + 1100, { faces: 2 })).hint).toBe('multiple_faces');
    const far = advanceLiveness(progress, face(0.1, T0 + 1100, { size: 0.1 }));
    expect(far.hint).toBe('move_closer');
    expect(far.progress.trail).toEqual([]);
  });

  it('asks the person to look straight before the first step counts', () => {
    const r = advanceLiveness(leftFirst(), face(0.3, T0));
    expect(r.hint).toBe('look_straight');
  });

  it('expires after its time limit and stays expired', () => {
    const r = advanceLiveness(leftFirst(), face(0, T0 + LIVENESS_LIMITS.durationMs + 1));
    expect(r.progress.state).toBe('expired');
    expect(advanceLiveness(r.progress, face(0, T0 + 1)).hint).toBe('expired');
  });

  it('fails only an active challenge', () => {
    expect(failLiveness(leftFirst(), 'different people').state).toBe('failed');
    const passed: LivenessProgress = { ...leftFirst(), state: 'passed' };
    expect(failLiveness(passed, 'late').state).toBe('passed');
  });

  it('ends as unavailable when the server cannot measure faces', () => {
    const ended = markLivenessUnavailable(leftFirst(), 'Face models are not installed.');
    expect(ended.state).toBe('unavailable');
    expect(advanceLiveness(ended, face(0, T0)).hint).toBe('unavailable');
  });
});

describe('when the selfie step lets the applicant move on', () => {
  const attempt = (state: LivenessProgress['state'], expiresAt = T0 + 90_000) => ({ state, expiresAt });
  const now = T0 + 1_000;

  it('waits while a challenge is running or nothing was tried', () => {
    expect(livenessStepSettled([], now)).toBe(false);
    expect(livenessStepSettled([attempt('active')], now)).toBe(false);
  });

  it('settles on a pass, a failure or a server that cannot run it', () => {
    expect(livenessStepSettled([attempt('expired'), attempt('passed')], now)).toBe(true);
    expect(livenessStepSettled([attempt('failed')], now)).toBe(true);
    expect(livenessStepSettled([attempt('unavailable')], now)).toBe(true);
  });

  it('lets the applicant retry an expired challenge, then settles once attempts run out', () => {
    expect(livenessStepSettled([attempt('expired'), attempt('expired')], now)).toBe(false);
    const all = Array.from({ length: LIVENESS_LIMITS.maxAttempts }, () => attempt('expired'));
    expect(livenessStepSettled(all, now)).toBe(true);
  });

  it('counts a challenge abandoned past its deadline as expired', () => {
    const abandoned = Array.from({ length: LIVENESS_LIMITS.maxAttempts }, () => attempt('active', T0));
    expect(livenessStepSettled(abandoned, now)).toBe(true);
    expect(livenessStepSettled(abandoned, T0 - 1)).toBe(false);
  });
});
