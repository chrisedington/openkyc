import { Check, RotateCcw, ScanFace, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LivenessHint, LivenessPose, LivenessState } from '@openkyc/core/browser';
import { apiFetch, ApiError } from '../../lib/api.ts';
import { plural } from '../../lib/text.ts';
import { useKeepFocus } from '../../lib/use-keep-focus.ts';
import { useAnnounceChange } from './announcer.tsx';
import { flowClosed, problemText } from './flow.ts';
import { useHeld } from './use-held.ts';
import {
  HINT_COPY,
  INSTRUCTION,
  LivenessHandedOff,
  LivenessPassed,
  LivenessViewfinder,
} from './LivenessViews.tsx';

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
  | { kind: 'handed_off'; noSelfie: boolean }
  | { kind: 'retry'; reason: string }
  | { kind: 'camera_error'; reason: string };

/** Frames go one at a time, about three a second: enough to follow a head turn, light on data. */
const FRAME_INTERVAL_MS = 330;
// A correction is said once it has held for a second: frame by frame it can come and go three
// times a second, which read out would bury the instructions.
const HINT_HOLD_MS = 1_000;
const FRAME_WIDTH = 640;
/** One frame that does not get through is a phone's signal dipping, not the end of the attempt. */
const FRAME_TIMEOUT_MS = 8_000;
const MAX_FRAME_FAILURES = 4;
/** While the server still holds the last attempt open, ask how it stands this often. */
const SETTLE_POLL_MS = 4_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function cameraProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera access is blocked. Allow the camera for this page in your browser settings, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera was found. Open this link on a device with a camera, or carry on without a selfie.';
  }
  if (name === 'NotReadableError') return 'Another app is using the camera. Close it, then try again.';
  return 'The camera could not start. Try again, or carry on without a selfie.';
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
  if (progress.settled) return { kind: 'handed_off', noSelfie: false };
  if (progress.state === 'expired') return { kind: 'retry', reason: RETRY_REASON };
  return { kind: 'intro' };
}

const RETRY_REASON = 'That took a little too long. It only needs a few seconds, so let’s try again.';

export function LivenessCapture(props: {
  token: string;
  progress: LivenessProgress;
  /** Something changed on the server: ask it again. `passed` is already known, so it need not wait. */
  onChange: (now?: 'passed') => void;
}) {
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

  /** Ends the attempt on this side and says why; the server's count of attempts is asked for again. */
  const interrupt = useCallback(
    (reason: string) => {
      stopCamera();
      setPhase({ kind: 'retry', reason });
      onChange();
    },
    [stopCamera, onChange],
  );

  // A phone takes the camera away when the page is left, for a call or another app, and the frames
  // sent after that show nothing: stop and say so rather than run the attempt out on a frozen picture.
  useEffect(() => {
    if (!running) return;
    const left = () => {
      if (document.visibilityState === 'hidden') {
        interrupt('The camera stopped when you left this page. Stay on it for the few seconds this takes.');
      }
    };
    const ended = () => interrupt('The camera stopped. Check nothing else is using it, then try again.');
    const track = streamRef.current?.getVideoTracks()[0];
    document.addEventListener('visibilitychange', left);
    track?.addEventListener('ended', ended);
    return () => {
      document.removeEventListener('visibilitychange', left);
      track?.removeEventListener('ended', ended);
    };
  }, [running, interrupt]);

  const sendFrames = async (run: number, sessionId: string) => {
    const canvas = document.createElement('canvas');
    let failures = 0;
    while (runRef.current === run) {
      const startedAt = performance.now();
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        await sleep(100);
        continue;
      }
      canvas.width = FRAME_WIDTH;
      canvas.height = Math.round((video.videoHeight / video.videoWidth) * FRAME_WIDTH);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      if (!blob || runRef.current !== run) {
        await sleep(100);
        continue;
      }
      const form = new FormData();
      form.set('frame', blob, 'frame.jpg');
      let answer: FrameAnswer;
      const giveUp = new AbortController();
      const timer = setTimeout(() => giveUp.abort(), FRAME_TIMEOUT_MS);
      try {
        answer = await apiFetch<FrameAnswer>(`/api/applicant/${token}/liveness/${sessionId}/frames`, {
          method: 'POST',
          body: form,
          signal: giveUp.signal,
        });
        failures = 0;
      } catch (error) {
        if (runRef.current !== run) return;
        if (error instanceof ApiError && error.status === 429) {
          await sleep(1000);
          continue;
        }
        failures += 1;
        // The server allows a gap between frames, so one that is lost only restarts the turn.
        if (!flowClosed(error) && failures <= MAX_FRAME_FAILURES) {
          await sleep(400);
          continue;
        }
        interrupt(
          error instanceof ApiError
            ? problemText(error)
            : 'We lost the connection. Check your signal and try again.',
        );
        return;
      } finally {
        clearTimeout(timer);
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
              : { kind: 'handed_off', noSelfie: false },
        );
        onChange(answer.state === 'passed' ? 'passed' : undefined);
        return;
      }
      setPhase({ kind: 'running', steps: answer.steps, stepIndex: answer.stepIndex, hint: answer.hint });
      const wait = FRAME_INTERVAL_MS - (performance.now() - startedAt);
      if (wait > 0) await sleep(wait);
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
        setPhase({ kind: 'camera_error', reason: problemText(error) });
        if (flowClosed(error)) onChange();
        return;
      }
    }
    setPhase({ kind: 'handed_off', noSelfie: true });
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
      if (runRef.current !== run) return;
      if (challenge.state !== 'active') {
        stopCamera();
        setPhase({ kind: 'handed_off', noSelfie: true });
        return;
      }
      setPhase({ kind: 'running', steps: challenge.steps, stepIndex: 0, hint: 'hold_still' });
      void sendFrames(run, challenge.id);
    } catch (error) {
      stopCamera();
      if (error instanceof ApiError && error.code === 'attempts_exhausted') {
        setPhase({ kind: 'handed_off', noSelfie: false });
        onChange();
        return;
      }
      if (flowClosed(error)) onChange();
      setPhase(
        error instanceof ApiError
          ? { kind: 'retry', reason: problemText(error) }
          : { kind: 'camera_error', reason: cameraProblem(error) },
      );
    }
  };

  // Nothing left to try with, whatever ended the last attempt: a person looks instead.
  const handedOff =
    phase.kind === 'handed_off' || (phase.kind === 'retry' && (props.progress.settled || attemptsLeft === 0));
  // Out of attempts while the server still holds the last one open (it was cut off, not finished):
  // the step settles when that attempt's time runs out, so keep asking until it has.
  const unsettled = handedOff && !props.progress.settled;
  useEffect(() => {
    if (!unsettled) return;
    const poll = setInterval(() => onChange(), SETTLE_POLL_MS);
    return () => clearInterval(poll);
  }, [unsettled, onChange]);
  // The answer to the first ask is usually already on its way: only a real wait is shown as one.
  const finishing = useHeld(unsettled, 1_500);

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
            ? finishing
              ? 'Finishing up. This can take a minute. Keep this page open.'
              : 'You can carry on. A person will check your details instead.'
            : null,
  );
  const startRef = useRef<HTMLButtonElement>(null);
  const keepFocus = useKeepFocus(() => startRef.current);

  if (phase.kind === 'passed') {
    return (
      <div {...keepFocus}>
        <LivenessPassed />
      </div>
    );
  }

  if (handedOff) {
    return (
      <div {...keepFocus}>
        <LivenessHandedOff noSelfie={phase.kind === 'handed_off' && phase.noSelfie} finishing={finishing} />
      </div>
    );
  }

  if (phase.kind === 'running') {
    return (
      <div {...keepFocus}>
        <LivenessViewfinder
          videoRef={videoRef}
          steps={phase.steps}
          stepIndex={phase.stepIndex}
          hint={phase.hint}
          flash={flash}
        />
      </div>
    );
  }

  const problem = phase.kind === 'retry' || phase.kind === 'camera_error' ? phase.reason : null;
  const starting = phase.kind === 'starting';
  return (
    <div className="space-y-4" data-testid="liveness-intro" {...keepFocus}>
      <div className="flex flex-col items-center rounded-2xl bg-surface-2 px-6 py-7 text-center">
        <span className="flex size-14 items-center justify-center rounded-2xl bg-white text-brand shadow-sm">
          {phase.kind === 'camera_error' ? (
            <VideoOff size={26} aria-hidden />
          ) : (
            <ScanFace size={28} aria-hidden />
          )}
        </span>
        {phase.kind === 'retry' && (
          <p className="mt-4 text-[16px] font-semibold text-ink-950">Let’s try that again</p>
        )}
        <p className="body-pretty mt-3 max-w-[30ch] text-[14px] leading-relaxed text-ink-600">
          Look at the camera, then turn your head slowly to each side when asked. It takes about ten seconds.
        </p>
        <ul className="mt-4 grid w-full gap-1.5 text-left text-[13.5px] text-ink-700">
          {['Find good, even light', 'Take off sunglasses or a hat', 'Make sure no one else is in view'].map(
            (tip) => (
              <li key={tip} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2.5">
                <Check size={14} className="shrink-0 text-brand" aria-hidden /> {tip}
              </li>
            ),
          )}
        </ul>
      </div>
      {problem && (
        <p
          className="fade-in rounded-xl bg-review-soft px-3.5 py-2.5 text-[13px] leading-snug text-review"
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
        onClick={starting ? undefined : () => void start()}
        aria-disabled={starting || undefined}
        data-testid="liveness-start"
        className="btn-press flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-950 px-4 text-[15px] font-medium text-white hover:bg-ink-800 aria-disabled:opacity-60"
      >
        {phase.kind === 'retry' || phase.kind === 'camera_error' ? (
          <RotateCcw size={16} aria-hidden />
        ) : (
          <ScanFace size={17} aria-hidden />
        )}
        {starting ? 'Starting camera…' : phase.kind === 'intro' ? 'Start camera' : 'Try again'}
      </button>
      {phase.kind === 'camera_error' && (
        <button
          type="button"
          onClick={() => void skipWithoutCamera()}
          data-testid="liveness-no-camera"
          className="btn-press min-h-11 w-full rounded-xl px-4 text-[14px] font-medium text-ink-700 hover:bg-surface-2"
        >
          Continue without a selfie
        </button>
      )}
      {phase.kind === 'retry' && attemptsLeft > 0 && (
        <p className="text-center text-[13px] text-ink-500" data-testid="liveness-attempts-left">
          {attemptsLeft === 1 ? 'This is your last try.' : `${plural(attemptsLeft, 'try', 'tries')} left.`}
        </p>
      )}
      <p className="body-pretty text-center text-[12.5px] leading-relaxed text-ink-500">
        Your camera is used only for this step. We keep still photos from it, not a video.
      </p>
    </div>
  );
}
