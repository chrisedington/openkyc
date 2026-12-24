import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A destructive action that asks once before it runs. The first press swaps the button for the
 * question, with the keyboard on the safe answer; the action's own failure is said beside it.
 * `run` rejects with the words to show, or resolves once the thing is gone.
 */
export function ConfirmAction({
  label,
  ariaLabel,
  question,
  confirmLabel,
  busyLabel,
  keepLabel = 'Cancel',
  run,
  testId,
  triggerClassName = 'px-2.5 py-1 text-[12.5px] font-medium text-declined hover:bg-declined-soft',
  children,
}: {
  /** The button as it rests: "Revoke". */
  label?: string;
  ariaLabel?: string;
  /** What is asked, when the action needs more than its confirm button says. */
  question?: string;
  confirmLabel: string;
  busyLabel: string;
  keepLabel?: string;
  run: () => Promise<void>;
  /** Test ids: `<testId>`, `<testId>-confirm` and `<testId>-cancel`. */
  testId: string;
  triggerClassName?: string;
  /** The resting button's content when it is an icon rather than `label`. */
  children?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const keep = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);

  // The keyboard follows the swap both ways, so nobody is dropped at the top of the page.
  useEffect(() => {
    if (asking) keep.current?.focus();
    else if (wasAsking.current) trigger.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  const confirm = async () => {
    setPending(true);
    setError('');
    try {
      await run();
      // Where the row stays after the action (a key shown as revoked), the button comes back.
      setAsking(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'That did not go through. Try again.');
    } finally {
      setPending(false);
    }
  };

  if (!asking) {
    return (
      <button
        ref={trigger}
        type="button"
        onClick={() => {
          setError('');
          setAsking(true);
        }}
        aria-label={ariaLabel}
        data-testid={testId}
        className={`btn-press rounded-lg ${triggerClassName}`}
      >
        {children ?? label}
      </button>
    );
  }
  return (
    <span
      className="fade-in inline-flex flex-wrap items-center justify-end gap-1.5 text-[12.5px]"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !pending) {
          event.stopPropagation();
          setAsking(false);
        }
      }}
    >
      {question && <span className="text-ink-700">{question}</span>}
      <button
        type="button"
        onClick={() => void confirm()}
        disabled={pending}
        aria-busy={pending}
        data-testid={`${testId}-confirm`}
        className="btn-press rounded-lg bg-declined px-2.5 py-1 font-medium text-white hover:opacity-90 disabled:opacity-60"
      >
        {pending ? busyLabel : confirmLabel}
      </button>
      <button
        ref={keep}
        type="button"
        onClick={() => setAsking(false)}
        disabled={pending}
        data-testid={`${testId}-cancel`}
        className="btn-press rounded-lg px-2.5 py-1 font-medium text-ink-700 hover:bg-ink-100 disabled:opacity-60"
      >
        {keepLabel}
      </button>
      {error && (
        <span role="alert" className="w-full text-right text-declined" data-testid={`${testId}-error`}>
          {error}
        </span>
      )}
    </span>
  );
}
