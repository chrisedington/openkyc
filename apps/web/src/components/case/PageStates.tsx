import { AlertCircle, ArrowLeft, RotateCw, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { CaseState } from '@openkyc/core/browser';
import type { ComposerMode } from './DecisionComposer.tsx';

/** What the page says once a decision went through, from where the case stands after it. */
export function noticeFor(mode: ComposerMode, state: CaseState | undefined): string {
  switch (mode) {
    case 'request_info':
      return 'Request sent. The applicant sees your message the next time they open their link.';
    case 'withdraw':
      return 'Case withdrawn.';
    case 'rerun':
      return 'Checks started again. Their results appear here when they finish.';
    case 'second_disagree':
      return 'Returned for another review, with your reason.';
    case 'second_confirm':
      return state === 'approved' || state === 'declined'
        ? `Confirmed. The case is ${state}.`
        : 'Decision confirmed.';
    case 'approve':
    case 'decline':
      if (state === 'awaiting_second_approval') {
        return 'Proposed. It takes effect once a second reviewer confirms it.';
      }
      return state === 'approved' || state === 'declined' ? `Case ${state}.` : 'Decision recorded.';
  }
}

export function CaseSkeleton() {
  return (
    <div className="animate-pulse" data-testid="case-loading" aria-busy="true">
      <span className="sr-only">Loading the case</span>
      <div className="border-b border-border bg-white px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center gap-4">
          <div className="size-10 shrink-0 rounded-xl bg-ink-100" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-4 w-56 max-w-full rounded bg-ink-100" />
            <div className="h-3 w-80 max-w-full rounded bg-ink-100" />
          </div>
        </div>
      </div>
      <div className="p-4 sm:p-6">
        <div className="mx-auto grid max-w-6xl gap-4 lg:grid-cols-[7fr_5fr]">
          <div className="h-56 rounded-xl bg-ink-100/70" />
          <div className="h-56 rounded-xl bg-ink-100/70" />
          <div className="h-64 rounded-xl bg-ink-100/70 lg:col-span-2" />
        </div>
      </div>
    </div>
  );
}

/** The case could not be shown at all: it is not in this workspace, or the read failed. */
export function CaseLoadError({
  message,
  notFound,
  onRetry,
}: {
  message: string;
  notFound: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="mx-auto max-w-md px-6 py-20 text-center" role="alert" data-testid="case-load-error">
      <AlertCircle size={24} className="mx-auto text-ink-500" aria-hidden />
      <p className="mt-3 font-medium text-ink-900">
        {notFound ? 'This case does not exist in this workspace.' : message}
      </p>
      <p className="mt-1 text-[13px] text-ink-500">
        {notFound
          ? 'It may belong to another workspace, or the link may be mistyped.'
          : 'Check the connection and try again.'}
      </p>
      <div className="mt-4 flex justify-center gap-2">
        {!notFound && (
          <button
            type="button"
            onClick={onRetry}
            data-testid="case-retry"
            className="btn-press flex items-center gap-1.5 rounded-lg bg-ink-950 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-ink-800"
          >
            <RotateCw size={13} aria-hidden /> Try again
          </button>
        )}
        <Link
          to="/cases"
          data-testid="case-back-to-cases"
          className="btn-press flex items-center gap-1.5 rounded-lg border border-border bg-white px-3.5 py-1.5 text-[13px] font-medium text-ink-700 hover:bg-ink-50"
        >
          <ArrowLeft size={14} aria-hidden /> Back to cases
        </Link>
      </div>
    </div>
  );
}

/** The case is on screen but its live updates have stopped arriving. */
export function StoppedUpdating({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const [retrying, setRetrying] = useState(false);
  return (
    <div
      className="fade-in flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-review-soft/70 px-4 py-3 text-[13px] text-ink-800"
      role="alert"
      data-testid="case-refresh-failed"
    >
      <WifiOff size={16} className="shrink-0 text-review" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium text-ink-950">This page has stopped updating.</span> It shows the case as
        it was when it last loaded.
      </p>
      <button
        type="button"
        disabled={retrying}
        aria-busy={retrying}
        onClick={() => {
          setRetrying(true);
          void onRetry().finally(() => setRetrying(false));
        }}
        data-testid="case-refresh-retry"
        className="btn-press flex items-center gap-1.5 rounded-lg border border-border bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800 hover:bg-ink-50 disabled:opacity-60"
      >
        <RotateCw size={13} className={retrying ? 'animate-spin' : ''} aria-hidden />
        {retrying ? 'Trying…' : 'Try again'}
      </button>
    </div>
  );
}
