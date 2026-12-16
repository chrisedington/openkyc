import { useEffect, useRef, useState } from 'react';
import { ApiError, apiFetch, currentHold, workspaceRestored } from '../lib/api.ts';
import { BlockingDialog } from './BlockingDialog.tsx';

/** How long moving back may take before the person can choose again. */
const SWITCH_TIMEOUT_MS = 15_000;

/**
 * Shown when the server refused a request because this browser moved to another workspace, in
 * another tab or window. A browser works in one workspace at a time, so the person either moves it
 * back to the workspace this tab shows, keeping the page as it is, or opens the one it moved to.
 */
export function WorkspaceChangedNotice({
  workspace,
  onContinued,
}: {
  workspace: { id: string; name: string };
  onContinued: () => void;
}) {
  const continueButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // An answer that lands after this notice was replaced, such as by the notice that someone else
  // signed in, must neither release reads nor dismiss what replaced it.
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const continueHere = async () => {
    setBusy(true);
    setError('');
    // The reads this choice is for: a late answer must not release a later console's.
    const hold = currentHold();
    try {
      await apiFetch('/api/security/switch-workspace', {
        method: 'POST',
        body: JSON.stringify({ organizationId: workspace.id }),
        // A request that never answers would otherwise leave both choices disabled for good.
        signal: AbortSignal.timeout(SWITCH_TIMEOUT_MS),
      });
      if (!shown.current) return;
      // Should a resumed read be refused again before this notice closes, it stays open, and both
      // choices must work for that refusal too.
      setBusy(false);
      workspaceRestored(hold);
      onContinued();
    } catch (e) {
      if (!shown.current) return;
      setError(
        e instanceof ApiError
          ? e.message
          : e instanceof DOMException && e.name === 'TimeoutError'
            ? 'No answer came back. Try again, or open the workspace the other tab chose.'
            : 'The workspace could not be opened.',
      );
      setBusy(false);
    }
  };

  return (
    <BlockingDialog
      title="Another tab switched workspace"
      testId="workspace-changed"
      initialFocus={continueButton}
    >
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
        A browser works in one workspace at a time, and another tab or window has moved this one out of{' '}
        <span className="font-medium text-ink-950">{workspace.name}</span>. Nothing was changed from this tab.
      </p>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
        Continue here to move back to {workspace.name} and keep this page as it is, or open the workspace the
        other tab chose.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-declined" data-testid="workspace-changed-error">
          {error}
        </p>
      )}
      <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={() => window.location.assign('/cases')}
          // Once moving back has started, the other choice waits: the two would race for the session.
          disabled={busy}
          data-testid="workspace-changed-open-other"
          className="btn-press w-full rounded-xl px-3.5 py-2 text-[13px] font-medium text-ink-700 hover:bg-ink-50 disabled:opacity-50 sm:w-auto"
        >
          Open the other workspace
        </button>
        <button
          ref={continueButton}
          type="button"
          onClick={() => void continueHere()}
          disabled={busy}
          data-testid="workspace-changed-continue"
          className="btn-press w-full rounded-xl bg-ink-950 px-4 py-2 text-[13px] font-medium text-white hover:bg-ink-800 disabled:opacity-60 sm:w-auto"
        >
          {busy ? 'Opening…' : `Continue in ${workspace.name}`}
        </button>
      </div>
    </BlockingDialog>
  );
}
