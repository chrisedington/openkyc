import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

/**
 * A modal the person may walk away from: Escape, the backdrop or its own close button all close it.
 * The browser holds the keyboard inside it and keeps the page behind it still; focus goes back to
 * where it was when the dialog closes. For a question that has to be answered, use BlockingDialog.
 */
export function Dialog({
  labelledBy,
  label,
  testId,
  onClose,
  className = 'dialog-in m-auto w-[calc(100%-2rem)] max-w-lg',
  children,
}: {
  /** The id of the heading that names the dialog, or `label` when it has none on screen. */
  labelledBy?: string;
  label?: string;
  testId: string;
  onClose: () => void;
  /** Where the dialog sits, how big it is and how it arrives: `dialog-in` unless it says otherwise. */
  className?: string;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // A press that starts inside and ends on the backdrop, as when selecting text, is not a dismissal.
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    const before = document.activeElement;
    el.showModal();
    return () => {
      if (el.open) el.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  const onBackdrop = (event: MouseEvent) => event.target === dialog.current;
  return (
    <dialog
      ref={dialog}
      aria-labelledby={labelledBy}
      aria-label={label}
      data-testid={testId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        pressedBackdrop.current = onBackdrop(event);
      }}
      onClick={(event) => {
        if (pressedBackdrop.current && onBackdrop(event)) onClose();
      }}
      className={`overflow-visible bg-transparent p-0 text-ink-700 backdrop:bg-ink-950/35 backdrop:backdrop-blur-[2px] ${className}`}
    >
      {children}
    </dialog>
  );
}
