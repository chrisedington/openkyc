import { useEffect, useState } from 'react';
import type { CheckReadiness } from '@openkyc/core/browser';
import { apiFetch } from './api.ts';

/**
 * What each check in this workspace uses, as the server works it out from the saved providers.
 * Null until it loads, and if it fails: what it would warn about is shown on each case anyway.
 */
export function useReadiness(): CheckReadiness[] | null {
  const [checks, setChecks] = useState<CheckReadiness[] | null>(null);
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
  }, []);
  return checks;
}
