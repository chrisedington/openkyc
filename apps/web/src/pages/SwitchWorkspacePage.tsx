import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useBlocker, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { ApiError, apiFetch } from '../lib/api.ts';

const PATH = '/switch-workspace';

/**
 * Opens another workspace by leaving the console for a moment: a page with unpublished edits asks
 * first, as it does for any link, and the console then starts afresh, so nothing read or edited
 * in one workspace stays on screen, or is published, in the next.
 */
export function openWorkspace(navigate: NavigateFunction, organizationId: string): void {
  void navigate(PATH, { state: { organizationId } });
}

export const SWITCH_WORKSPACE_PATH = PATH;

function targetOf(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !('organizationId' in state)) return null;
  return typeof state.organizationId === 'string' ? state.organizationId : null;
}

export function SwitchWorkspacePage() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const target = targetOf(state);
  const [error, setError] = useState('');
  // Until the switch settles, nothing leaves this page, Back included: the console would come back
  // naming the old workspace while the session moved to the new one.
  const switching = useRef(target !== null);
  const [heldBack, setHeldBack] = useState(false);
  const blocker = useBlocker(
    useCallback(() => {
      if (!switching.current) return false;
      setHeldBack(true);
      return true;
    }, []),
  );
  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset();
  }, [blocker]);

  useEffect(() => {
    if (!target) return;
    let active = true;
    switching.current = true;
    apiFetch('/api/security/switch-workspace', {
      method: 'POST',
      body: JSON.stringify({ organizationId: target }),
    })
      .then(() => {
        if (!active) return;
        switching.current = false;
        void navigate('/cases', { replace: true });
      })
      .catch((e: unknown) => {
        if (!active) return;
        switching.current = false;
        setError(e instanceof ApiError ? e.message : 'The workspace could not be opened.');
      });
    return () => {
      active = false;
    };
  }, [target, navigate]);

  // Reached without a workspace to open, such as by reloading: back to the console.
  if (!target) return <Navigate to="/cases" replace />;
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center gap-3 bg-ink-50 px-6 text-center text-[13px] text-ink-500"
      data-testid="switch-workspace"
    >
      {error ? (
        <>
          <p role="alert" className="text-declined" data-testid="switch-workspace-error">
            {error}
          </p>
          <Link
            to="/cases"
            replace
            data-testid="switch-workspace-back"
            className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white"
          >
            Back to the workspace you were in
          </Link>
        </>
      ) : (
        <p role="status">
          Opening workspace…
          {heldBack && (
            <span className="mt-1 block text-ink-600" data-testid="switch-workspace-held">
              It opens first, so the page you go to shows the workspace you are in.
            </span>
          )}
        </p>
      )}
    </div>
  );
}
