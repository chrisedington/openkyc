import { Check, ChevronLeft, ChevronRight, Loader2, UserCheck } from 'lucide-react';
import type { RefObject } from 'react';
import type { LivenessHint, LivenessPose } from '@openkyc/core/browser';

export const INSTRUCTION: Record<LivenessPose, string> = {
  center: 'Look straight at the camera',
  left: 'Slowly turn your head to your left',
  right: 'Slowly turn your head to your right',
};
const POSE_LABEL: Record<LivenessPose, string> = { center: 'Straight', left: 'Left', right: 'Right' };
/** Corrections the person needs to make; shown in amber with the oval. */
export const HINT_COPY: Partial<Record<LivenessHint, string>> = {
  no_face: 'We can’t see your face',
  multiple_faces: 'Make sure only you are in view',
  move_closer: 'Move a little closer',
  look_straight: 'Face the camera first',
};

export function LivenessPassed() {
  return (
    <div
      className="fade-in flex flex-col items-center rounded-2xl bg-approved-soft px-6 py-8 text-center"
      data-testid="liveness-passed"
    >
      <span className="capture-pop flex size-14 items-center justify-center rounded-full bg-approved text-white">
        <Check size={28} strokeWidth={2.5} aria-hidden />
      </span>
      <p className="mt-4 text-[16px] font-semibold text-ink-950">Selfie done</p>
      <p className="mt-1 text-[13.5px] text-ink-600">Thanks, that’s all we need from the camera.</p>
    </div>
  );
}

/**
 * The step is settled without a pass, so a person looks instead. `finishing`: the server has not
 * closed the last attempt yet, so the flow cannot go on quite yet, and the page says it is waiting.
 */
export function LivenessHandedOff(props: { noSelfie: boolean; finishing: boolean }) {
  return (
    <div
      className="fade-in flex flex-col items-center rounded-2xl bg-surface-2 px-6 py-8 text-center"
      data-testid="liveness-handed-off"
    >
      <span className="capture-pop flex size-14 items-center justify-center rounded-full bg-white text-brand shadow-sm">
        <UserCheck size={26} aria-hidden />
      </span>
      <p className="mt-4 text-[16px] font-semibold text-ink-950">
        {props.finishing ? 'Almost there' : 'You can carry on'}
      </p>
      <p className="body-pretty mt-1 max-w-[32ch] text-[13.5px] leading-relaxed text-ink-600">
        {props.noSelfie ? 'No selfie was taken.' : 'We couldn’t finish the selfie this time.'} A person will
        check your details instead, which can take a little longer.
      </p>
      {props.finishing && (
        <div className="fade-in mt-4 text-[13.5px]" data-testid="liveness-finishing">
          <p className="flex items-center justify-center gap-2 font-medium text-ink-800">
            <Loader2 size={15} className="animate-spin" aria-hidden />
            Finishing up…
          </p>
          <p className="mt-0.5 text-ink-600">This can take a minute. Keep this page open.</p>
        </div>
      )}
    </div>
  );
}

/** The camera's view while the challenge runs: the oval to fit in, which way to turn, and how far along. */
export function LivenessViewfinder(props: {
  videoRef: RefObject<HTMLVideoElement | null>;
  steps: LivenessPose[];
  stepIndex: number;
  hint: LivenessHint;
  flash: boolean;
}) {
  const pose = props.steps[props.stepIndex] ?? 'center';
  const hint = HINT_COPY[props.hint];
  return (
    <div className="space-y-3" data-testid="liveness-running">
      <div className="relative mx-auto aspect-[3/4] w-full max-w-[340px] overflow-hidden rounded-3xl bg-ink-950">
        <video
          ref={props.videoRef}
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
            className={`transition-[stroke] duration-300 ${props.flash ? 'stroke-verdigris-300' : hint ? 'stroke-amber-300' : 'stroke-white/90'}`}
          />
        </svg>
        {pose !== 'center' && (
          <div
            className={`absolute top-1/2 -translate-y-1/2 text-white ${pose === 'left' ? 'left-2' : 'right-2'}`}
            style={{ ['--nudge' as string]: pose === 'left' ? '-8px' : '8px' }}
          >
            <span className="capture-nudge block">
              {pose === 'left' ? (
                <ChevronLeft size={34} strokeWidth={2.5} aria-hidden />
              ) : (
                <ChevronRight size={34} strokeWidth={2.5} aria-hidden />
              )}
            </span>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/85 to-transparent px-4 pt-10 pb-4 text-center">
          <p className="text-[17px] font-semibold text-white" data-testid="liveness-instruction">
            {INSTRUCTION[pose]}
          </p>
          <p className="mt-0.5 h-5 text-[13.5px] text-amber-200" data-testid="liveness-hint">
            {hint ?? ''}
          </p>
        </div>
      </div>
      <ol className="flex justify-center gap-2" aria-label="Progress">
        {props.steps.map((step, i) => (
          <li
            key={step}
            aria-current={i === props.stepIndex ? 'step' : undefined}
            className={`flex items-center gap-1 rounded-full px-3 py-1 text-[12.5px] font-medium transition-colors duration-300 ${
              i < props.stepIndex
                ? 'bg-approved-soft text-approved'
                : i === props.stepIndex
                  ? 'bg-ink-950 text-white'
                  : 'bg-ink-100 text-ink-600'
            }`}
          >
            {i < props.stepIndex && <Check size={12} strokeWidth={3} aria-hidden />}
            {POSE_LABEL[step]}
            {i < props.stepIndex && <span className="sr-only">, done</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}
