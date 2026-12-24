import { Loader2, RotateCw, WifiOff } from 'lucide-react';
import { useRef, useState } from 'react';
import { useLocation, useRouteError } from 'react-router';
import { AuthFrame } from '../AuthFrame.tsx';
import { BlockingDialog } from '../BlockingDialog.tsx';

/** Shown while the console finds out who is signed in. */
export function ConsoleLoading() {
  return (
    <div
      role="status"
      data-testid="console-loading"
      className="flex min-h-dvh items-center justify-center gap-2 bg-ink-50 text-[13px] text-ink-500"
    >
      <Loader2 size={15} className="animate-spin" aria-hidden />
      Opening your workspace…
    </div>
  );
}

/**
 * The console could not find out who is signed in: the server did not answer, or answered with a
 * fault. That is not the same as being signed out, so the person stays where they are and tries again.
 */
export function ConsoleUnavailable({ onRetry }: { onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <AuthFrame testId="console-unavailable" title="Could not connect">
      <span className="mt-6 flex size-10 items-center justify-center rounded-xl bg-review-soft text-review">
        <WifiOff size={19} strokeWidth={1.75} aria-hidden />
      </span>
      <h1 className="heading-balance mt-4 text-[20px] font-semibold tracking-tight text-ink-950">
        We could not reach the server
      </h1>
      <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
        You have not been signed out, and nothing was lost. Check your connection, then try again.
      </p>
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true);
          void onRetry().finally(() => setBusy(false));
        }}
        data-testid="console-unavailable-retry"
        className="btn-press mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white enabled:hover:bg-ink-800 disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={15} className="animate-spin" aria-hidden />
        ) : (
          <RotateCw size={15} aria-hidden />
        )}
        {busy ? 'Trying…' : 'Try again'}
      </button>
    </AuthFrame>
  );
}

/**
 * The server answered a request with "sign in to continue": the session ran out, or was ended from
 * another tab or device. The page stays behind the notice so nothing typed is lost from view, and
 * signing in comes back to it.
 */
export function SignedOutNotice() {
  const { pathname, search } = useLocation();
  const signIn = useRef<HTMLButtonElement>(null);
  return (
    <BlockingDialog title="You have been signed out" testId="signed-out" initialFocus={signIn}>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
        Your sign-in ran out, or it was ended from another tab or device. Anything not yet saved on this page
        was not sent. Sign in again to come back to it.
      </p>
      <div className="mt-5 flex justify-end">
        <button
          ref={signIn}
          type="button"
          // A full load: the console opens again for whoever signs in.
          onClick={() => window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`)}
          data-testid="signed-out-sign-in"
          className="btn-press w-full rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 sm:w-auto"
        >
          Sign in again
        </button>
      </div>
    </BlockingDialog>
  );
}

/** What a page shows when it fails to draw, in place of the router's bare stack trace. */
export function RouteError() {
  const error = useRouteError();
  // The fault itself goes to the console for whoever is debugging; the page says what to do.
  console.error(error);
  return (
    <AuthFrame testId="route-error" title="Something went wrong">
      <h1 className="heading-balance mt-6 text-[20px] font-semibold tracking-tight text-ink-950">
        This page hit a problem
      </h1>
      <p className="body-pretty mt-1.5 text-[13.5px] leading-relaxed text-ink-500">
        Something on this page failed to load. Nothing you saved is lost. Reload to try again, or go back to
        your cases.
      </p>
      <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
        <button
          type="button"
          onClick={() => window.location.reload()}
          data-testid="route-error-reload"
          className="btn-press flex flex-1 items-center justify-center gap-2 rounded-xl bg-ink-950 py-2.5 text-[14px] font-medium text-white hover:bg-ink-800"
        >
          <RotateCw size={15} aria-hidden /> Reload
        </button>
        <a
          href="/cases"
          data-testid="route-error-home"
          className="btn-press flex-1 rounded-xl border border-border py-2.5 text-center text-[13.5px] font-medium text-ink-800 hover:bg-ink-50"
        >
          Go to cases
        </a>
      </div>
    </AuthFrame>
  );
}
