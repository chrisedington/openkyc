import { useEffect } from 'react';

/** Calls `onFocus` each time the window regains focus, such as on coming back from another tab. */
export function useWindowFocus(onFocus: () => void): void {
  useEffect(() => {
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [onFocus]);
}
