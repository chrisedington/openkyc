import { Link2Off, Loader2, RotateCw, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { ScreenHeading } from './ApplicantShell.tsx';

/** The screens before there is a flow to show, which have no business's name to frame them yet. */
function Plain(props: { icon: ReactNode; testId: string; title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-ink-50 p-4">
      <div className="surface-card fade-in w-full max-w-sm p-7 text-center" data-testid={props.testId}>
        <span className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-surface-2 text-ink-600">
          {props.icon}
        </span>
        <ScreenHeading className="heading-balance text-[17px] font-semibold text-ink-950">
          {props.title}
        </ScreenHeading>
        {props.children}
      </div>
    </main>
  );
}

const BODY = 'body-pretty mt-1.5 text-[14px] leading-relaxed text-ink-600';

export function LoadingScreen() {
  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-ink-50 p-4 text-ink-600"
      data-testid="applicant-loading"
    >
      <Loader2 size={24} className="animate-spin text-ink-500" aria-hidden />
      <p className="text-[14px]" role="status">
        Loading your verification…
      </p>
    </main>
  );
}

/** The link names no verification: only the business that sent it can give another. */
export function LinkUnavailable() {
  return (
    <Plain
      icon={<Link2Off size={22} aria-hidden />}
      testId="applicant-link-unavailable"
      title="This link isn’t working"
    >
      <p className={BODY}>
        It may have expired or been withdrawn. Ask the business that sent it for a new one.
      </p>
    </Plain>
  );
}

/** The link may be fine: the page could not ask. Nothing sent so far is lost, and it can ask again. */
export function LoadFailed(props: { onRetry: () => void }) {
  return (
    <Plain
      icon={<WifiOff size={22} aria-hidden />}
      testId="applicant-load-failed"
      title="We couldn’t load your verification"
    >
      <p className={BODY}>Check your connection and try again. Anything you have already sent is safe.</p>
      <button
        type="button"
        onClick={props.onRetry}
        data-testid="applicant-load-retry"
        className="btn-press mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-950 px-4 text-[15px] font-medium text-white hover:bg-ink-800"
      >
        <RotateCw size={16} aria-hidden /> Try again
      </button>
    </Plain>
  );
}
