import { DEFAULT_BRAND_COLOR, textColorOn } from '@openkyc/core/browser';
import { ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Announcer } from './announcer.tsx';

export interface Brand {
  name: string;
  brandColor: string;
  logo: string | null;
}

/**
 * The business's logo or initial, its name, and progress in its colour: the top of every applicant
 * screen. A step after the first has a back arrow here, out of the way of the one button below.
 */
export function ApplicantHeader(props: {
  brand: Brand;
  progress?: { step: number; total: number };
  onBack?: () => void;
}) {
  const color = props.brand.brandColor || DEFAULT_BRAND_COLOR;
  return (
    <header className="px-5 pt-5 pb-4 sm:px-7 sm:pt-7">
      <div className="flex items-center gap-2.5">
        {props.onBack && (
          <button
            type="button"
            onClick={props.onBack}
            aria-label="Back"
            data-testid="applicant-back-button"
            className="btn-press -my-1.5 -ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-xl text-ink-700 transition-colors hover:bg-ink-100"
          >
            <ArrowLeft size={19} aria-hidden />
          </button>
        )}
        {props.brand.logo ? (
          <img
            src={props.brand.logo}
            alt=""
            className="size-8 rounded-lg object-contain"
            data-testid="applicant-brand-logo"
          />
        ) : (
          <span
            className="flex size-8 items-center justify-center rounded-lg text-[13px] font-semibold"
            style={{ backgroundColor: color, color: textColorOn(color) }}
          >
            {props.brand.name[0]?.toUpperCase()}
          </span>
        )}
        <span className="min-w-0 truncate text-[15px] font-semibold text-ink-950">{props.brand.name}</span>
        {props.progress && (
          <span className="tabular ml-auto shrink-0 text-[13px] text-ink-600" aria-hidden>
            Step {props.progress.step} of {props.progress.total}
          </span>
        )}
      </div>
      {props.progress && (
        <div
          className="mt-4 flex gap-1"
          role="progressbar"
          aria-label="Progress"
          aria-valuemin={0}
          aria-valuemax={props.progress.total}
          aria-valuenow={props.progress.step}
          aria-valuetext={`Step ${props.progress.step} of ${props.progress.total}`}
          data-testid="applicant-progress"
        >
          {Array.from({ length: props.progress.total }, (_, i) => (
            <span
              key={i}
              className="h-1.5 flex-1 rounded-full bg-ink-100 transition-colors duration-500"
              style={i < (props.progress?.step ?? 0) ? { backgroundColor: color } : undefined}
            />
          ))}
        </div>
      )}
    </header>
  );
}

let screenShown = false;

/**
 * A screen's main heading. When the flow moves to a new screen it takes focus, so a screen reader
 * announces the step and the keyboard starts from the top of it. The first screen after the page
 * loads leaves focus alone, so reading starts at the top, with the business's name.
 */
export function ScreenHeading(props: { children: ReactNode; className: string; testId?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Decided once per screen, so React running the effect twice in development cannot change it.
  const takesFocus = useRef<boolean | null>(null);
  useEffect(() => {
    takesFocus.current ??= screenShown;
    screenShown = true;
    if (takesFocus.current) heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1} className={`${props.className} outline-none`} data-testid={props.testId}>
      {props.children}
    </h1>
  );
}

/** The frame every applicant screen sits in: the business's name and colour, progress, and a footer. */
export function ApplicantShell(props: {
  brand: Brand;
  progress?: { step: number; total: number };
  onBack?: () => void;
  children: ReactNode;
}) {
  return (
    <Announcer>
      <div
        className="flex min-h-dvh flex-col items-center bg-ink-50 sm:justify-center sm:px-4 sm:py-10"
        data-testid="applicant-flow-page"
      >
        <div className="flex w-full max-w-[440px] flex-1 flex-col bg-white sm:flex-none sm:rounded-3xl sm:shadow-[var(--elev-md)]">
          <ApplicantHeader brand={props.brand} progress={props.progress} onBack={props.onBack} />
          <main className="flex flex-1 flex-col px-5 pb-5 sm:px-7 sm:pb-7">{props.children}</main>
          <footer className="flex items-center justify-center gap-1.5 border-t border-border px-5 py-3.5 text-[11.5px] text-ink-500">
            <Lock size={11} aria-hidden /> Encrypted · Verified with
            <span className="inline-flex items-center gap-1 font-medium text-ink-600">
              <ShieldCheck size={12} className="text-brand" aria-hidden /> OpenKYC
            </span>
          </footer>
        </div>
      </div>
    </Announcer>
  );
}
