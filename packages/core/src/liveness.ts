/**
 * The built-in liveness challenge: the applicant looks at the camera, then turns their head to
 * each side in an order the server picks. The browser streams small frames; the server measures
 * each one (faces found, head turn, face size) and this module decides what happens next.
 *
 * It proves someone followed live instructions in front of a camera, with the same face throughout.
 * It stops a still photo, a turn the wrong way and someone else stepping in. It is not tested against
 * presentation attacks: a video of the person, or photos of them turned each way, passes. Policy
 * decides whether a pass counts without a person (`trustBuiltInLiveness`; ADR 0031).
 */

/**
 * `active` until the challenge ends: `passed`; `failed` (the face changed); `expired` (out of
 * time or frames, retryable); `unavailable` (the server cannot measure faces, so it never ran).
 */
export const LIVENESS_STATES = ['active', 'passed', 'failed', 'expired', 'unavailable'] as const;
export type LivenessState = (typeof LIVENESS_STATES)[number];

/** Poses in the person's own terms: `left` means they turn their head to their left. */
export type LivenessPose = 'center' | 'left' | 'right';

export type LivenessHint =
  | 'no_face'
  | 'multiple_faces'
  | 'move_closer'
  | 'look_straight'
  | 'turn_left'
  | 'turn_right'
  | 'hold_still'
  | 'step_done'
  | 'done'
  | 'failed'
  | 'expired'
  | 'unavailable';

/** What the server measured on one frame. `yaw` follows `headYaw`: positive is the person's left. */
export interface LivenessFrame {
  faces: number;
  yaw: number | null;
  size: number | null;
  /** Server receive time, in milliseconds. The client's clock is never used. */
  at: number;
}

export interface LivenessProgress {
  state: LivenessState;
  steps: LivenessPose[];
  stepIndex: number;
  /** Head-turn readings of the current unbroken run of frames in this step. */
  trail: Array<{ yaw: number; at: number }>;
  framesSeen: number;
  expiresAt: number;
  failureReason?: string;
}

export const LIVENESS_LIMITS = {
  durationMs: 90_000,
  maxFrames: 400,
  /** A face smaller than this share of the frame is too far away to compare. */
  minFaceSize: 0.22,
  /** Looking straight: head turn within this many eye distances of zero. */
  centerYaw: 0.12,
  /** Turned: at least this far, in the direction asked. */
  turnedYaw: 0.25,
  /** A turn must cover at least this much head movement within one unbroken run of frames. */
  minTurnTravel: 0.2,
  /** Frames further apart than this break the run; the turn starts again. */
  maxGapMs: 1_500,
  /** A turn takes at least this long; a single jump between two frames is not a turn. */
  minTurnMs: 300,
  /** Movement back against the asked direction beyond this restarts the turn. */
  reversalTolerance: 0.06,
  minTurnFrames: 3,
  /** Challenges per case. After these the step is settled and a person looks at the selfie. */
  maxAttempts: 3,
} as const;

/** Center first, then both sides in a random order, so a recording made for one order fails the other. */
export function startLiveness(now: number, random: () => number = Math.random): LivenessProgress {
  const sides: LivenessPose[] = random() < 0.5 ? ['left', 'right'] : ['right', 'left'];
  return {
    state: 'active',
    steps: ['center', ...sides],
    stepIndex: 0,
    trail: [],
    framesSeen: 0,
    expiresAt: now + LIVENESS_LIMITS.durationMs,
  };
}

export interface LivenessStepResult {
  progress: LivenessProgress;
  hint: LivenessHint;
  /** Set when this frame completed a step: the pose it completed. The caller keeps this frame. */
  acceptedPose?: LivenessPose;
}

const signFor = (pose: LivenessPose) => (pose === 'left' ? 1 : -1);

function turnComplete(trail: LivenessProgress['trail'], pose: LivenessPose): boolean {
  const L = LIVENESS_LIMITS;
  const first = trail[0];
  const last = trail.at(-1);
  if (!first || !last || trail.length < L.minTurnFrames) return false;
  const s = signFor(pose);
  return (
    s * last.yaw >= L.turnedYaw &&
    s * (last.yaw - first.yaw) >= L.minTurnTravel &&
    last.at - first.at >= L.minTurnMs
  );
}

/** Advances the challenge by one measured frame. Pure: the caller persists the result. */
export function advanceLiveness(progress: LivenessProgress, frame: LivenessFrame): LivenessStepResult {
  const L = LIVENESS_LIMITS;
  if (progress.state !== 'active') {
    return { progress, hint: progress.state === 'passed' ? 'done' : progress.state };
  }
  const p: LivenessProgress = { ...progress, framesSeen: progress.framesSeen + 1 };
  if (frame.at > p.expiresAt || p.framesSeen > L.maxFrames) {
    return {
      progress: { ...p, state: 'expired', trail: [], failureReason: 'The challenge timed out.' },
      hint: 'expired',
    };
  }
  const pose = p.steps[p.stepIndex] ?? 'center';
  const broken = (hint: LivenessHint): LivenessStepResult => ({ progress: { ...p, trail: [] }, hint });

  if (frame.faces === 0 || frame.yaw === null || frame.size === null) return broken('no_face');
  if (frame.faces > 1) return broken('multiple_faces');
  if (frame.size < L.minFaceSize) return broken('move_closer');

  const previous = p.trail.at(-1);
  const continuous = previous !== undefined && frame.at - previous.at <= L.maxGapMs;
  const reading = { yaw: frame.yaw, at: frame.at };

  if (pose === 'center') {
    if (Math.abs(frame.yaw) > L.centerYaw) return broken('look_straight');
    // Two steady frames in a row, so a frame caught mid-movement does not count.
    if (continuous && Math.abs(previous.yaw) <= L.centerYaw) {
      return complete(p, pose);
    }
    return { progress: { ...p, trail: [reading] }, hint: 'hold_still' };
  }

  const s = signFor(pose);
  const reversed = previous !== undefined && s * (frame.yaw - previous.yaw) < -L.reversalTolerance;
  const trail = continuous && !reversed ? [...p.trail, reading] : [reading];
  if (turnComplete(trail, pose)) return complete({ ...p, trail }, pose);
  return { progress: { ...p, trail }, hint: pose === 'left' ? 'turn_left' : 'turn_right' };
}

function complete(p: LivenessProgress, pose: LivenessPose): LivenessStepResult {
  const stepIndex = p.stepIndex + 1;
  const finished = stepIndex >= p.steps.length;
  return {
    progress: { ...p, stepIndex, trail: [], state: finished ? 'passed' : 'active' },
    hint: finished ? 'done' : 'step_done',
    acceptedPose: pose,
  };
}

/** Ends an active challenge as failed, e.g. when the faces in the kept frames are different people. */
export function failLiveness(progress: LivenessProgress, reason: string): LivenessProgress {
  return endLiveness(progress, 'failed', reason);
}

/** Ends an active challenge that the server cannot run, e.g. because the face models are missing. */
export function markLivenessUnavailable(progress: LivenessProgress, reason: string): LivenessProgress {
  return endLiveness(progress, 'unavailable', reason);
}

function endLiveness(
  progress: LivenessProgress,
  state: 'failed' | 'unavailable',
  reason: string,
): LivenessProgress {
  return progress.state === 'active' ? { ...progress, state, trail: [], failureReason: reason } : progress;
}

/** A stored challenge's state as of `now`: one left active past its deadline was abandoned. */
export function livenessStateAt(
  attempt: { state: LivenessState; expiresAt: number },
  now: number,
): LivenessState {
  return attempt.state === 'active' && now > attempt.expiresAt ? 'expired' : attempt.state;
}

/**
 * Whether the selfie step lets the applicant move on. It does once a challenge passed, once one
 * ended in a way only a person can resolve (failed, or the server could not run it), or once
 * every attempt is used up. No ending traps the applicant; anything but a pass goes to a person.
 */
export function livenessStepSettled(
  attempts: ReadonlyArray<{ state: LivenessState; expiresAt: number }>,
  now: number,
): boolean {
  const states = attempts.map((a) => livenessStateAt(a, now));
  const last = states.at(-1);
  if (states.includes('passed') || last === 'failed' || last === 'unavailable') return true;
  return states.length >= LIVENESS_LIMITS.maxAttempts && last !== 'active';
}
