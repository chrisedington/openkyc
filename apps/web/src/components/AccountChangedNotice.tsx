import { useRef } from 'react';
import { BlockingDialog } from './BlockingDialog.tsx';

/**
 * Shown when the server refused a request because another tab signed this browser in as someone
 * else. Nothing on the page is theirs, so it cannot carry on: the console opens again for whoever
 * is signed in now.
 */
export function AccountChangedNotice() {
  const reload = useRef<HTMLButtonElement>(null);
  return (
    <BlockingDialog
      title="Someone else signed in on this browser"
      testId="account-changed"
      initialFocus={reload}
    >
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
        Another tab or window signed this browser in as a different person. Nothing was changed from this tab,
        and anything not yet saved here stays unsent: it belongs to whoever opened the page.
      </p>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
        Open the console again to carry on as the person signed in now.
      </p>
      <div className="mt-5 flex justify-end">
        <button
          ref={reload}
          type="button"
          onClick={() => window.location.assign('/cases')}
          data-testid="account-changed-reload"
          className="btn-press w-full rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 sm:w-auto"
        >
          Open the console again
        </button>
      </div>
    </BlockingDialog>
  );
}
