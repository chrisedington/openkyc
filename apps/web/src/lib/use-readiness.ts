import { useCallback, useEffect, useState } from 'react';
import type { CheckReadiness } from '@openkyc/core/browser';
import { apiFetch } from './api.ts';
import { useWindowFocus } from './use-window-focus.ts';

/**
 * What each check in this workspace uses, as the server works it out from the saved providers.
 * Null until it loads, and if the first read fails: what it would warn about is shown on each case
 * anyway. Read again when the window regains focus, and on `refresh`, because another admin may
 * change the providers while this page stays open. A later read that fails keeps the last answer,
 * so a dropped connection does not take a warning away; the next read replaces it.
 */
export function useReadiness(): { checks: CheckReadiness[] | null; refresh: () => void } {
  const [checks, setChecks] = useState<CheckReadiness[] | null>(null);
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    apiFetch<{ readiness: CheckReadiness[] }>('/api/v1/providers').then(
      (res) => {
        if (active) setChecks(res.readiness);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [asked]);

  useWindowFocus(refresh);

  return { checks, refresh };
}
