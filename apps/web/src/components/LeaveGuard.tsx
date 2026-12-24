import { useCallback, useEffect, useId, useRef } from 'react';
import { useBeforeUnload, useBlocker, type BlockerFunction } from 'react-router';
import { listed } from '../lib/text.ts';

/**
 * Asks before someone leaves a page with edits they have not published, which live only on that
 * page. A link or the back button opens this question; closing the tab or reloading opens the
 * browser's own, the only one a page can ask there. `unpublished` names what would be lost. A page
 * whose edits are saved rather than published says so with `title` and `lacking`.
 */
export function LeaveGuard({
  unpublished,
  title = 'Leave without publishing?',
  lacking = 'published',
  leaveLabel = 'Leave and drop changes',
}: {
  unpublished: readonly string[];
  /** The question the dialog asks. */
  title?: string;
  /** What the changes are not yet: "published", or "saved" on a page that saves. */
  lacking?: string;
  leaveLabel?: string;
}) {
  const dirty = unpublished.length > 0;
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname,
    [dirty],
  );
  const blocker = useBlocker(shouldBlock);
  useBeforeUnload(
    useCallback(
      (event: BeforeUnloadEvent) => {
        if (dirty) event.preventDefault();
      },
      [dirty],
    ),
  );

  const dialog = useRef<HTMLDialogElement>(null);
  const stayButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const blocked = blocker.state === 'blocked';
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (blocked && !el.open) {
      el.showModal();
      // Staying is the safe answer, so it is the one Enter gives.
      stayButton.current?.focus();
    }
    if (!blocked && el.open) el.close();
  }, [blocked]);

  const stay = () => blocker.reset?.();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        // Escape keeps the person on the page, the same as Keep editing.
        event.preventDefault();
        stay();
      }}
      data-testid="leave-guard"
      className="fade-in m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-ink-700 shadow-[var(--elev-md)] backdrop:bg-ink-950/35 backdrop:backdrop-blur-[2px]"
    >
      <h2 id={titleId} className="text-[16px] font-semibold text-ink-950">
        {title}
      </h2>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600" data-testid="leave-guard-what">
        {listed(unpublished)} {unpublished.length === 1 ? 'has' : 'have'} changes that are not {lacking}. They
        are kept only on this page, so leaving drops them.
      </p>
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={() => blocker.proceed?.()}
          data-testid="leave-guard-leave"
          className="btn-press rounded-xl px-3.5 py-2 text-[13px] font-medium text-declined hover:bg-declined-soft"
        >
          {leaveLabel}
        </button>
        <button
          ref={stayButton}
          type="button"
          onClick={stay}
          data-testid="leave-guard-stay"
          className="btn-press rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800"
        >
          Keep editing
        </button>
      </div>
    </dialog>
  );
}
