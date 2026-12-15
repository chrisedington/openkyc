import { Check, ChevronLeft, ChevronRight, RotateCcw, ScanFace, UserCheck, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LivenessHint, LivenessPose, LivenessState } from '@openkyc/core/browser';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { useKeepFocus } from '../../lib/use-keep-focus.ts';
import { useAnnounceChange } from './announcer.tsx';

interface FrameAnswer {
  state: LivenessState;
  hint: LivenessHint;
  acceptedPose?: LivenessPose;
  steps: LivenessPose[];
  stepIndex: number;
}

type Phase =
  | { kind: 'intro' }
  | { kind: 'starting' }
  | { kind: 'running'; steps: LivenessPose[]; stepIndex: number; hint: LivenessHint }
  | { kind: 'passed' }
  /** The step is settled without a pass: the applicant moves on and a person looks instead. */
  | { kind: 'handed_off' }
  | { kind: 'retry'; reason: string }
  | { kind: 'camera_error'; reason: string };

/** Frames go one at a time, about three a second: enough to follow a head turn, light on data. */
const FRAME_INTERVAL_MS = 330;
// A correction is said once it has held for a second: frame by frame it can come and go three
// times a second, which read out would bury the instructions.
const HINT_HOLD_MS = 1_000;
const FRAME_WIDTH = 640;

const INSTRUCTION: Record<LivenessPose, string> = {
  center: 'Look straight at the camera',
  left: 'Slowly turn your head to your left',
  right: 'Slowly turn your head to your right',
};
const POSE_LABEL: Record<LivenessPose, string> = { center: 'Straight', left: 'Left', right: 'Right' };
/** Corrections the person needs to make; shown in amber with the oval. */
const HINT_COPY: Partial<Record<LivenessHint, string>> = {
  no_face: 'We can’t see your face',
  multiple_faces: 'Make sure only you are in view',
  move_closer: 'Move a little closer',
  look_straight: 'Face the camera first',
};

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access is blocked. Allow the camera for this page in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found. Open this link on a phone or a computer with a camera.';
  }
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it, then try again.';
  return 'The camera could not start. Try again, or open this link on your phone.';
}

/**
 * The selfie step: a short guided head turn checked frame by frame on the server. The preview is
 * mirrored like a mirror; the frames sent are not, which is what the server expects.
 */
export interface LivenessProgress {
  state: LivenessState | null;
  attemptsLeft: number;
  settled: boolean;
}

function initialPhase(progress: LivenessProgress): Phase {
  if (progress.state === 'passed') return { kind: 'passed' };
  if (progress.settled) return { kind: 'handed_off' };
  if (progress.state === 'expired') return { kind: 'retry', reason: RETRY_REASON };
  return { kind: 'intro' };
}

const RETRY_REASON = 'That took a little too long. It only needs a few seconds, so let’s try again.';

export function LivenessCapture(props: { token: string; progress: LivenessProgress; onChange: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runRef = useRef(0);
  const [phase, setPhase] = useState<Phase>(() => initialPhase(props.progress));
  const [flash, setFlash] = useState(false);
  const { onChange, token } = props;
  const attemptsLeft = props.progress.attemptsLeft;

  const stopCamera = useCallback(() => {
    runRef.current += 1;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  // The video element mounts with the running phase; give it the stream once it exists.
  const running = phase.kind === 'running';
  useEffect(() => {
    const video = videoRef.current;
    if (!running || !video || !streamRef.current || video.srcObject === streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch(() => undefined);
  }, [running]);

  const sendFrames = async (run: number, sessionId: string) => {
    const canvas = document.createElement('canvas');
    while (runRef.current === run) {
      const startedAt = performance.now();
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      canvas.width = FRAME_WIDTH;
      canvas.height = Math.round((video.videoHeight / video.videoWidth) * FRAME_WIDTH);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      if (!blob || runRef.current !== run) {
        await new Promise((r) => setTimeout(r, 100));
        continue;
      }
      const form = new FormData();
      form.set('frame', blob, 'frame.jpg');
      let answer: FrameAnswer;
      try {
        answer = await apiFetch<FrameAnswer>(`/api/applicant/${token}/liveness/${sessionId}/frames`, {
          method: 'POST',
          body: form,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        stopCamera();
        setPhase({ kind: 'retry', reason: 'We lost the connection. Check your signal and try again.' });
        return;
      }
      if (runRef.current !== run) return;
      if (answer.acceptedPose) {
        setFlash(true);
        setTimeout(() => setFlash(false), 450);
      }
      if (answer.state !== 'active') {
        stopCamera();
        // Passed, or settled for a person to look at; an expired attempt can be tried again
        // while attempts remain. The server's progress decides which, so refresh it.
        setPhase(
          answer.state === 'passed'
            ? { kind: 'passed' }
            : answer.state === 'expired'
              ? { kind: 'retry', reason: RETRY_REASON }
              : { kind: 'handed_off' },
        );
        onChange();
        return;
      }
      setPhase({ kind: 'running', steps: answer.steps, stepIndex: answer.stepIndex, hint: answer.hint });
      const wait = FRAME_INTERVAL_MS - (performance.now() - startedAt);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  };

  /** Ends the step without a selfie, for someone who cannot use a camera; a person reviews instead. */
  const skipWithoutCamera = async () => {
    stopCamera();
    setPhase({ kind: 'starting' });
    try {
      await apiFetch(`/api/applicant/${token}/liveness`, {
        method: 'POST',
        body: JSON.stringify({ camera: 'unavailable' }),
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.code === 'attempts_exhausted')) {
        setPhase({
          kind: 'camera_error',
          reason: error instanceof Error ? error.message : 'Please try again.',
        });
        return;
      }
    }
    setPhase({ kind: 'handed_off' });
    onChange();
  };

  const start = async () => {
    stopCamera();
    const run = runRef.current;
    setPhase({ kind: 'starting' });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (runRef.current !== run) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      const challenge = await apiFetch<{ id: string; state: LivenessState; steps: LivenessPose[] }>(
        `/api/applicant/${token}/liveness`,
        { method: 'POST' },
      );
      onChange();
      if (challenge.state !== 'active') {
        stopCamera();
        setPhase({ kind: 'handed_off' });
        return;
      }
      setPhase({ kind: 'running', steps: challenge.steps, stepIndex: 0, hint: 'hold_still' });
      void sendFrames(run, challenge.id);
    } catch (error) {
      stopCamera();
      if (error instanceof ApiError && error.code === 'attempts_exhausted') {
        setPhase({ kind: 'handed_off' });
        onChange();
        return;
      }
      setPhase(
        error instanceof ApiError
          ? { kind: 'retry', reason: error.message }
          : { kind: 'camera_error', reason: cameraProblem(error) },
      );
    }
  };

  const handedOff = phase.kind === 'handed_off' || (phase.kind === 'retry' && props.progress.settled);
  const liveHint = phase.kind === 'running' ? phase.hint : null;
  const [steadyHint, setSteadyHint] = useState<LivenessHint | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSteadyHint(liveHint), HINT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [liveHint]);
  // The camera's instructions as they change, or a correction while one holds; a problem is an alert
  // of its own.
  useAnnounceChange(
    phase.kind === 'starting'
      ? 'Starting the camera…'
      : phase.kind === 'running'
        ? ((steadyHint ? HINT_COPY[steadyHint] : undefined) ??
          INSTRUCTION[phase.steps[phase.stepIndex] ?? 'center'])
        : phase.kind === 'passed'
          ? 'Selfie done. That’s all we need from the camera.'
          : handedOff
            ? 'You can carry on. A person will compare your photos instead.'
            : null,
  );
  const startRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useKeepFocus(() => startRef.current);

  if (phase.kind === 'passed') {
    return (
      <div
        className="fade-in flex flex-col items-center rounded-2xl bg-approved-soft px-6 py-8 text-center"
        data-testid="liveness-passed"
        onFocus={keepFocus.onFocus}
      >
        <span className="capture-pop flex size-14 items-center justify-center rounded-full bg-approved text-white">
          <Check size={28} strokeWidth={2.5} />
        </span>
        <p className="mt-4 text-[15px] font-semibold text-ink-950">Selfie done</p>
        <p className="mt-1 text-[12.5px] text-ink-600">Thanks — that’s all we need from the camera.</p>
      </div>
    );
  }

  // Out of attempts after an expiry: the server has settled the step.
  if (handedOff) {
    return (
      <div
        className="fade-in flex flex-col items-center rounded-2xl bg-surface-2 px-6 py-8 text-center"
        data-testid="liveness-handed-off"
        onFocus={keepFocus.onFocus}
      >
        <span className="capture-pop flex size-14 items-center justify-center rounded-full bg-white text-brand shadow-sm">
          <UserCheck size={26} />
        </span>
        <p className="mt-4 text-[15px] font-semibold text-ink-950">You can carry on</p>
        <p className="body-pretty mt-1 max-w-[30ch] text-[12.5px] leading-relaxed text-ink-600">
          We couldn’t finish the video selfie this time. A person will compare your photos instead, which can
          take a little longer.
        </p>
      </div>
    );
  }

  if (phase.kind === 'running') {
    const pose = phase.steps[phase.stepIndex] ?? 'center';
    const hint = HINT_COPY[phase.hint];
    return (
      <div className="space-y-3" data-testid="liveness-running" onFocus={keepFocus.onFocus}>
        <div className="relative mx-auto aspect-[3/4] w-full max-w-[340px] overflow-hidden rounded-3xl bg-ink-950">
          <video
            ref={videoRef}
            playsInline
            muted
            className="absolute inset-0 size-full -scale-x-100 object-cover"
            data-testid="liveness-video"
          />
          <svg viewBox="0 0 300 400" className="absolute inset-0 size-full" aria-hidden>
            <defs>
              <mask id="liveness-oval">
                <rect width="300" height="400" fill="white" />
                <ellipse cx="150" cy="185" rx="104" ry="138" fill="black" />
              </mask>
            </defs>
            <rect width="300" height="400" fill="rgb(11 21 23 / 0.55)" mask="url(#liveness-oval)" />
            <ellipse
              cx="150"
              cy="185"
              rx="104"
              ry="138"
              fill="none"
              strokeWidth="3"
              className={`transition-[stroke] duration-300 ${flash ? 'stroke-verdigris-300' : hint ? 'stroke-amber-300' : 'stroke-white/90'}`}
            />
          </svg>
          {pose !== 'center' && (
            <div
              className={`absolute top-1/2 -translate-y-1/2 text-white ${pose === 'left' ? 'left-2' : 'right-2'}`}
              style={{ ['--nudge' as string]: pose === 'left' ? '-8px' : '8px' }}
            >
              <span className="capture-nudge block">
                {pose === 'left' ? (
                  <ChevronLeft size={34} strokeWidth={2.5} />
                ) : (
                  <ChevronRight size={34} strokeWidth={2.5} />
                )}
              </span>
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/85 to-transparent px-4 pt-10 pb-4 text-center">
            <p className="text-[16px] font-semibold text-white" data-testid="liveness-instruction">
              {INSTRUCTION[pose]}
            </p>
            <p className="mt-0.5 h-4 text-[12.5px] text-amber-200" data-testid="liveness-hint">
              {hint ?? ''}
            </p>
          </div>
        </div>
        <ol className="flex justify-center gap-2" aria-label="Progress">
          {phase.steps.map((step, i) => (
            <li
              key={step}
              aria-current={i === phase.stepIndex ? 'step' : undefined}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors duration-300 ${
                i < phase.stepIndex
                  ? 'bg-approved-soft text-approved'
                  : i === phase.stepIndex
                    ? 'bg-ink-950 text-white'
                    : 'bg-ink-100 text-ink-500'
              }`}
            >
              {i < phase.stepIndex && <Check size={11} strokeWidth={3} />}
              {POSE_LABEL[step]}
              {i < phase.stepIndex && <span className="sr-only">, done</span>}
            </li>
          ))}
        </ol>
      </div>
    );
  }

  const problem = phase.kind === 'retry' || phase.kind === 'camera_error' ? phase.reason : null;
  return (
    <div className="space-y-4" data-testid="liveness-intro" onFocus={keepFocus.onFocus}>
      <div className="flex flex-col items-center rounded-2xl bg-surface-2 px-6 py-7 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-white text-brand shadow-sm">
          {phase.kind === 'camera_error' ? <VideoOff size={26} /> : <ScanFace size={28} />}
        </span>
        {phase.kind === 'retry' && (
          <p className="mt-4 text-[15px] font-semibold text-ink-950">Let’s try that again</p>
        )}
        <p className="body-pretty mt-3 max-w-[30ch] text-[13px] leading-relaxed text-ink-600">
          Look at the camera, then turn your head slowly to each side when asked. It takes about ten seconds.
        </p>
        <ul className="mt-4 grid w-full gap-1.5 text-left text-[12.5px] text-ink-700">
          {['Find good, even light', 'Take off sunglasses or a hat', 'Make sure no one else is in view'].map(
            (tip) => (
              <li key={tip} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2">
                <Check size={13} className="text-brand" /> {tip}
              </li>
            ),
          )}
        </ul>
      </div>
      {problem && (
        <p
          className="fade-in rounded-xl bg-review-soft px-3.5 py-2.5 text-[12.5px] text-review"
          role="alert"
          data-testid="liveness-problem"
        >
          {problem}
        </p>
      )}
      {/* Busy rather than disabled while the camera starts, so it keeps focus. */}
      <button
        ref={startRef}
        type="button"
        onClick={phase.kind === 'starting' ? undefined : () => void start()}
        aria-disabled={phase.kind === 'starting' || undefined}
        data-testid="liveness-start"
        className="btn-press flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-3 text-[13.5px] font-medium text-white hover:bg-ink-800 aria-disabled:opacity-60"
      >
        {phase.kind === 'retry' || phase.kind === 'camera_error' ? (
          <RotateCcw size={15} />
        ) : (
          <ScanFace size={16} />
        )}
        {phase.kind === 'starting'
          ? 'Starting camera…'
          : phase.kind === 'intro'
            ? 'Start camera'
            : 'Try again'}
      </button>
      {phase.kind === 'camera_error' && (
        <button
          type="button"
          onClick={() => void skipWithoutCamera()}
          data-testid="liveness-no-camera"
          className="btn-press w-full rounded-xl py-2.5 text-[13px] font-medium text-ink-700 hover:bg-surface-2"
        >
          Continue without a selfie
        </button>
      )}
      {phase.kind === 'retry' && attemptsLeft > 0 && (
        <p className="text-center text-[12px] text-ink-500" data-testid="liveness-attempts-left">
          {attemptsLeft === 1 ? 'Last try' : `${attemptsLeft} tries left`}
        </p>
      )}
      <p className="text-center text-[11.5px] text-ink-500">
        Your camera is used only for this step. We keep three still frames, not a video.
      </p>
    </div>
  );
}
