import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useBlocker, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { ApiError, apiFetch } from '../lib/api.ts';

const PATH = '/switch-workspace';
/** How long a switch may take before the page offers a way on without it. */
export const SLOW_SWITCH_MS = 8_000;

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
  // useBlocker takes hold only after the render that follows its first effect, so for a moment
  // after this page first paints, Back would still leave it. Nothing is shown until then: this
  // effect re-renders in the same batch as useBlocker's, and the router holds Back before the
  // page appears.
  const [guarded, setGuarded] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect -- the second render is the point: useBlocker gives no other sign that it holds.
  useEffect(() => setGuarded(true), []);

  // A switch that does not settle must not keep the person here. The way on opens the console,
  // which reads the workspace the session is in, so nothing assumes the switch failed or landed.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!target) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_SWITCH_MS);
    return () => window.clearTimeout(timer);
  }, [target]);
  const openConsole = () => {
    switching.current = false;
    void navigate('/cases', { replace: true });
  };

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
  if (!guarded) return <div className="min-h-screen bg-ink-50" />;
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
        <>
          <p role="status">
            Opening workspace…
            {heldBack && !slow && (
              <span className="mt-1 block text-ink-600" data-testid="switch-workspace-held">
                It opens first, so the page you go to shows the workspace you are in.
              </span>
            )}
            {slow && (
              <span className="mt-1 block text-ink-600" data-testid="switch-workspace-slow">
                This is taking longer than usual. The console shows whichever workspace you are in.
              </span>
            )}
          </p>
          {slow && (
            <button
              type="button"
              onClick={openConsole}
              data-testid="switch-workspace-open-console"
              className="btn-press rounded-lg bg-ink-950 px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-ink-800"
            >
              Open the console
            </button>
          )}
        </>
      )}
    </div>
  );
}
