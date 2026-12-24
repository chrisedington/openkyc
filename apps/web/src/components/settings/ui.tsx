import { AlertCircle, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** 16px on a phone, so iOS does not zoom the page when the field takes focus. */
export const INPUT =
  'h-10 rounded-xl border border-border bg-white px-3 text-base text-ink-950 transition-colors duration-150 hover:border-border-strong disabled:bg-ink-50 disabled:text-ink-500 disabled:hover:border-border sm:text-[13.5px]';

/** The one main action of a card. */
export const BTN_PRIMARY =
  'btn-press inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-ink-950 px-4 text-[13.5px] font-medium text-white enabled:hover:bg-ink-800 disabled:cursor-default disabled:opacity-50';

/** An action beside the main one. */
export const BTN_SECONDARY =
  'btn-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-border bg-white px-3 text-[12.5px] font-medium text-ink-800 enabled:hover:border-border-strong enabled:hover:bg-ink-50 disabled:cursor-default disabled:opacity-50';

/** A way out of a step: Cancel, Done. */
export const BTN_QUIET =
  'btn-press inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-[12.5px] font-medium text-ink-600 enabled:hover:bg-ink-100 enabled:hover:text-ink-950 disabled:cursor-default disabled:opacity-50';

/** How a ConfirmAction rests when it sits among secondary buttons. */
export const CONFIRM_TRIGGER =
  'inline-flex h-9 items-center gap-1.5 px-3 text-[12.5px] font-medium text-declined hover:bg-declined-soft';

export const LABEL = 'block text-[12.5px] font-medium text-ink-800';
export const HINT = 'text-[12px] leading-relaxed text-ink-500';

/**
 * One card of Settings: what it is, a line on what it is for, its one main action on the right,
 * then its body. The body brings its own padding, so a list can run edge to edge.
 */
export function SettingsCard({
  icon: Icon,
  title,
  description,
  action,
  testId,
  className = '',
  children,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  testId: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={`surface-card min-w-0 ${className}`} data-testid={testId}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 p-5">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink-950">
            {Icon && <Icon size={16} strokeWidth={1.75} className="shrink-0 text-brand" aria-hidden />}
            {title}
          </h2>
          {description && (
            <p className="body-pretty mt-1 max-w-[80ch] text-[12.5px] leading-relaxed text-ink-500">
              {description}
            </p>
          )}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** What went wrong with the action beside it, said where the person is looking. */
export function InlineError({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <p
      role="alert"
      data-testid={testId}
      className="fade-in flex items-start gap-1.5 text-[12.5px] leading-relaxed text-declined"
    >
      <AlertCircle size={13} className="mt-[3px] shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Under a list that is still on screen after a later read of it failed: it may be out of date. */
export function StaleList({ onRetry, testId }: { onRetry: () => void; testId: string }) {
  return (
    <p role="alert" className="border-t border-border px-5 py-3 text-[12.5px] text-declined">
      The list could not be refreshed, so it may be out of date.{' '}
      <button
        type="button"
        onClick={onRetry}
        data-testid={testId}
        className="font-medium underline underline-offset-2"
      >
        Try again
      </button>
    </p>
  );
}
