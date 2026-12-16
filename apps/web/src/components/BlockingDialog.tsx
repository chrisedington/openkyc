import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';

/**
 * A modal the person has to answer before the page goes on. It opens as soon as it is shown and
 * puts focus on `initialFocus`, and Escape does not close it: there is no safe way to carry on
 * without choosing.
 */
export function BlockingDialog({
  title,
  testId,
  initialFocus,
  children,
}: {
  title: string;
  testId: string;
  initialFocus: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    const before = document.activeElement;
    el.showModal();
    initialFocus.current?.focus();
    // Taking an open dialog off the page does not hand focus back as closing it does, so it is
    // handed back here, to where the person was when the dialog opened.
    return () => {
      if (el.open) el.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, [initialFocus]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => event.preventDefault()}
      data-testid={testId}
      className="fade-in m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-6 text-ink-700 shadow-[var(--elev-md)] backdrop:bg-ink-950/35 backdrop:backdrop-blur-[2px]"
    >
      <h2 id={titleId} className="text-[16px] font-semibold text-ink-950">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
