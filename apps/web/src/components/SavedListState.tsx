import { AlertCircle, RotateCw } from 'lucide-react';
import type { SavedListLoad } from '../lib/use-saved-list.ts';

/**
 * What an editor shows while its saved list loads, or when it cannot be read: a placeholder in the
 * editor's shape, or what went wrong and another try. Nothing once the list is ready.
 */
export function SavedListState({
  load,
  what,
  testId,
  onRetry,
}: {
  load: SavedListLoad;
  /** What the list holds, as a sentence starts: "Workflows". */
  what: string;
  testId: string;
  onRetry: () => void;
}) {
  // Kept in place whatever the state, so a screen reader hears the list loading again after a retry.
  const status = (
    <p role="status" className="sr-only">
      {load === 'loading' ? `Loading ${what.toLowerCase()}…` : ''}
    </p>
  );
  if (load === 'failed') {
    return (
      <>
        {status}
        <div
          role="alert"
          data-testid={`${testId}-load-error`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-declined-soft px-4 py-3 text-[13px] text-declined"
        >
          <span className="flex items-center gap-2">
            <AlertCircle size={14} /> {what} could not be loaded.
          </span>
          <button
            type="button"
            onClick={onRetry}
            data-testid={`${testId}-retry`}
            className="btn-press flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-medium text-ink-800"
          >
            <RotateCw size={13} /> Try again
          </button>
        </div>
      </>
    );
  }
  if (load === 'loading') {
    return (
      <>
        {status}
        <div aria-hidden data-testid={`${testId}-loading`} className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="surface-card h-32 animate-pulse" />
          <div className="surface-card h-96 animate-pulse" />
        </div>
      </>
    );
  }
  return status;
}
