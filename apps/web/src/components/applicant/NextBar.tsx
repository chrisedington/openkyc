import { AlertCircle, ArrowRight, Loader2, RotateCw } from 'lucide-react';
import { useHeld } from './use-held.ts';

/** What the step's one button does, or why there is none yet. */
export type NextAction =
  | {
      kind: 'go';
      label: string;
      busyLabel: string;
      /** The step is complete: the filled button. Otherwise it is a way past, and reads as one. */
      primary: boolean;
      arrow: boolean;
    }
  | { kind: 'waiting'; for: string };

/**
 * The foot of every step: what went wrong, if anything, and the one button that moves on. It
 * stays in view over a long step. While a step has nothing to go on with, the same space says
 * what it is waiting for, so the page does not jump when the button arrives.
 */
export function NextBar(props: {
  action: NextAction;
  busy: boolean;
  error: string;
  /** The page could not ask the server how things stand, so what it shows may be behind. */
  stale: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { action, busy } = props;
  // A moment is normal; past that, say so, or the wait reads as the page having stopped.
  const slow = useHeld(busy, 2_500);
  return (
    // Only the button stays in view over a long step: a note of what is missing need not cover it.
    <div className={`-mx-1 mt-auto bg-white px-1 pt-5 pb-1 ${action.kind === 'go' ? 'sticky bottom-0' : ''}`}>
      {props.error && (
        <p
          data-testid="applicant-error"
          role="alert"
          className="fade-in mb-3 flex items-start gap-2 rounded-xl bg-declined-soft px-3.5 py-2.5 text-[13.5px] leading-snug text-declined"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
          <span>{props.error}</span>
        </p>
      )}
      {props.stale && !props.error && (
        <div
          role="alert"
          className="fade-in mb-3 flex items-center gap-2 rounded-xl bg-review-soft py-1 pr-1 pl-3.5 text-[13.5px] leading-snug text-ink-900"
          data-testid="applicant-stale"
        >
          <span className="min-w-0 flex-1">Couldn’t update. Check your connection.</span>
          <button
            type="button"
            onClick={props.refreshing ? undefined : props.onRefresh}
            aria-disabled={props.refreshing || undefined}
            data-testid="applicant-stale-retry"
            className="btn-press inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 font-medium text-ink-950 hover:bg-white/70 aria-disabled:opacity-60"
          >
            <RotateCw size={14} className={props.refreshing ? 'animate-spin' : ''} aria-hidden />
            {props.refreshing ? 'Trying…' : 'Try again'}
          </button>
        </div>
      )}
      {action.kind === 'waiting' ? (
        <p
          className="flex min-h-12 items-center justify-center rounded-xl bg-surface-2 px-4 text-center text-[14px] text-ink-600"
          data-testid="applicant-next-waiting"
        >
          {action.for}
        </p>
      ) : (
        // Busy rather than disabled, so it keeps focus and still says what it is doing.
        <button
          type="submit"
          aria-disabled={busy || undefined}
          data-testid="applicant-next-button"
          className={`btn-press fade-in flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-medium aria-disabled:opacity-70 ${
            action.primary
              ? 'bg-ink-950 text-white hover:bg-ink-800'
              : 'border border-border-strong bg-white text-ink-800 hover:bg-ink-50'
          }`}
        >
          {busy ? (
            <>
              <Loader2 size={16} className="animate-spin" aria-hidden /> {action.busyLabel}
            </>
          ) : (
            <>
              {action.label}
              {action.arrow && <ArrowRight size={16} aria-hidden />}
            </>
          )}
        </button>
      )}
      <p
        className="mt-2 h-4 text-center text-[12.5px] text-ink-500"
        aria-live="polite"
        data-testid="applicant-slow"
      >
        {slow ? 'This can take a moment. Keep this page open.' : ''}
      </p>
    </div>
  );
}
