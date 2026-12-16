import { useEffect } from 'react';
import { choosingWorkspace } from './api.ts';

/** How often a live view refreshes itself: quickly while something it shows is being worked on. */
const LIVE_REFRESH_MS = { busy: 4_000, idle: 30_000 };

/**
 * Calls `refresh` on a timer while the tab is visible, and again when it comes back into view, so a
 * view that is left open catches up with work finishing elsewhere. `refresh` should keep its identity
 * between renders (useCallback), or the timer starts over on each one.
 */
export function useLiveRefresh(refresh: () => void, options: { busy: boolean; enabled?: boolean }): void {
  const { busy, enabled = true } = options;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      // While the person chooses between workspaces, a refresh would only wait for their choice.
      if (document.visibilityState === 'visible' && !choosingWorkspace()) refresh();
    };
    const timer = setInterval(tick, busy ? LIVE_REFRESH_MS.busy : LIVE_REFRESH_MS.idle);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [refresh, busy, enabled]);
}
