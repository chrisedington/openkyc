import { AlertCircle, RotateCw, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * What an area shows when it has nothing in it yet: what it is for, why it is empty, and the one
 * action that fills it. It sits where the content will, so the page keeps its shape.
 */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  testId,
}: {
  icon?: LucideIcon;
  title: string;
  /** Why it is empty, and what fills it. */
  children?: ReactNode;
  action?: ReactNode;
  testId: string;
}) {
  return (
    <div className="px-6 py-12 text-center" data-testid={testId}>
      {Icon && (
        <span className="mx-auto flex size-10 items-center justify-center rounded-xl bg-ink-100 text-ink-500">
          <Icon size={18} strokeWidth={1.75} aria-hidden />
        </span>
      )}
      <p className={`font-medium text-ink-900 ${Icon ? 'mt-3' : ''}`}>{title}</p>
      {children && (
        <p className="body-pretty mx-auto mt-1 max-w-md text-[13px] leading-relaxed text-ink-500">
          {children}
        </p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** What an area shows when its data did not load: that it failed, and another try. */
export function LoadError({
  what,
  onRetry,
  testId,
}: {
  /** What did not load, as a sentence starts: "The audit log". */
  what: string;
  onRetry: () => void;
  testId: string;
}) {
  return (
    <div className="px-6 py-12 text-center" role="alert" data-testid={testId}>
      <AlertCircle size={20} className="mx-auto text-declined" aria-hidden />
      <p className="mt-2 font-medium text-ink-900">{what} did not load</p>
      <p className="mt-1 text-[13px] text-ink-500">Check the connection and try again.</p>
      <button
        type="button"
        onClick={onRetry}
        data-testid={`${testId}-retry`}
        className="btn-press mt-4 inline-flex items-center gap-1.5 rounded-xl border border-border bg-white px-4 py-2 text-[13px] font-medium text-ink-800 hover:bg-ink-50"
      >
        <RotateCw size={13} aria-hidden /> Try again
      </button>
    </div>
  );
}

/** Placeholder rows in the shape of a list, while it loads. */
export function SkeletonList({ rows = 5, testId }: { rows?: number; testId?: string }) {
  return (
    <div aria-hidden data-testid={testId} className="divide-y divide-border">
      {Array.from({ length: rows }, (_, i) => `row-${i}`).map((key, i) => (
        <div key={key} className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="space-y-1.5">
            <div
              className="h-3 animate-pulse rounded bg-ink-100"
              style={{ width: `${180 - ((i * 37) % 70)}px` }}
            />
            <div className="h-2.5 w-28 animate-pulse rounded bg-ink-100/70" />
          </div>
          <div className="h-3 w-20 animate-pulse rounded bg-ink-100/70" />
        </div>
      ))}
    </div>
  );
}
