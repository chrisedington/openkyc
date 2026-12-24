import { useLayoutEffect } from 'react';

/**
 * Tells the page the names of the items with unpublished edits, whenever they change. It does so
 * before the browser paints the edit, so the page's leave question is armed by the keystroke that
 * made the edit and not a moment after it.
 */
export function useReportNames(names: readonly string[], report: (names: string[]) => void): void {
  const key = JSON.stringify(names);
  useLayoutEffect(() => {
    report(JSON.parse(key) as string[]);
  }, [key, report]);
}
