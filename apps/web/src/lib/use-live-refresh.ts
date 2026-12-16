import { useEffect } from 'react';
import { choosingWorkspace } from './api.ts';

/** How often a live view refreshes itself: quickly while something it shows is being worked on. */
const LIVE_REFRESH_MS = { busy: 4_000, idle: 30_000 };

/**
 * Calls `poll` every `every` milliseconds until the function it returns is called. A tick is skipped
 * while the person chooses between workspaces, when a read would only wait for their choice and then
 * go with every other at once, and, with `onlyVisible`, while the tab is out of view.
 */
export function startPolling(poll: () => void, every: number, onlyVisible = false): () => void {
  const timer = setInterval(() => {
    if (choosingWorkspace() || (onlyVisible && document.visibilityState !== 'visible')) return;
    poll();
  }, every);
  return () => clearInterval(timer);
}

/** `startPolling` for as long as a component shows, while `every` is set. `poll` should keep its identity. */
export function usePolling(poll: () => void, every: number | undefined, onlyVisible = false): void {
  useEffect(() => (every ? startPolling(poll, every, onlyVisible) : undefined), [poll, every, onlyVisible]);
}

/**
 * Calls `refresh` on a timer while the tab is visible, and again when it comes back into view, so a
 * view that is left open catches up with work finishing elsewhere. `refresh` should keep its identity
 * between renders (useCallback), or the timer starts over on each one.
 */
export function useLiveRefresh(refresh: () => void, options: { busy: boolean; enabled?: boolean }): void {
  const { busy, enabled = true } = options;
  usePolling(refresh, enabled ? (busy ? LIVE_REFRESH_MS.busy : LIVE_REFRESH_MS.idle) : undefined, true);
  useEffect(() => {
    if (!enabled) return;
    const shown = () => {
      if (document.visibilityState === 'visible' && !choosingWorkspace()) refresh();
    };
    document.addEventListener('visibilitychange', shown);
    return () => document.removeEventListener('visibilitychange', shown);
  }, [refresh, enabled]);
}
