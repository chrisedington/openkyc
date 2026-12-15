import { useLayoutEffect, useRef, type FocusEvent, type MouseEvent } from 'react';

/**
 * Keeps focus on the screen when the control that had it goes away, as when a button gives way to
 * a result. Without this, focus falls to the top of the page and a screen reader starts over.
 * Spread the result on the component's outer element; focus goes to `fallback()` or, without one,
 * the screen's heading. Focus the person moved somewhere else is left alone.
 *
 * Safari does not focus a button that is clicked or tapped, so there would be no focus to keep:
 * a button pressed inside the element takes focus first, as Chromium and Firefox already give it.
 * Focus rings show only for `:focus-visible`, so a mouse or a finger sees no ring.
 */
export function useKeepFocus(fallback: () => HTMLElement | null | undefined): {
  onFocus: (event: FocusEvent) => void;
  onClickCapture: (event: MouseEvent) => void;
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
    onClickCapture: (event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button && button !== document.activeElement) button.focus({ preventScroll: true });
    },
  };
}
