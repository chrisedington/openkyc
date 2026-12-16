import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, apiFetch, workspaceRestored } from '../lib/api.ts';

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
  const dialog = useRef<HTMLDialogElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) {
      el.showModal();
      continueButton.current?.focus();
    }
  }, []);

  const continueHere = async () => {
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/security/switch-workspace', {
        method: 'POST',
        body: JSON.stringify({ organizationId: workspace.id }),
      });
      workspaceRestored();
      dialog.current?.close();
      onContinued();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The workspace could not be opened.');
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      // There is no safe way to carry on without choosing, so Escape does not close it.
      onCancel={(event) => event.preventDefault()}
      data-testid="workspace-changed"
      className="fade-in m-auto w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-6 text-ink-700 shadow-[var(--elev-md)] backdrop:bg-ink-950/35 backdrop:backdrop-blur-[2px]"
    >
      <h2 id={titleId} className="text-[16px] font-semibold text-ink-950">
        Another tab switched workspace
      </h2>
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
    </dialog>
  );
}
