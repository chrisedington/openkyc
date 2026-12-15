import { useLayoutEffect, useRef, type FocusEvent } from 'react';

/**
 * Keeps focus on the screen when the control that had it goes away, as when a button gives way to
 * a result. Without this, focus falls to the top of the page and a screen reader starts over. Put
 * `onFocus` on the component's outer element; focus goes to `fallback()` or, without one, the
 * screen's heading. Focus the person moved somewhere else is left alone.
 */
export function useKeepFocus(fallback: () => HTMLElement | null | undefined): {
  onFocus: (event: FocusEvent) => void;
} {
  const last = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const lost = last.current;
    if (!lost || lost.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    last.current = null;
    (fallback() ?? document.querySelector<HTMLElement>('main h1'))?.focus({ preventScroll: true });
  });
  return {
    onFocus: (event) => {
      last.current = event.target;
    },
  };
}
