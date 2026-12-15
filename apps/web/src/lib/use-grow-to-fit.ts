import { useLayoutEffect, type RefObject } from 'react';

/**
 * Grows a textarea to fit its text where the browser does not (`field-sizing: content` is missing
 * in Firefox), up to its CSS max-height, past which it scrolls. Where the browser does, it does nothing.
 * It measures after every render of the component that holds the box, which is every keystroke.
 */
export function useGrowToFit(ref: RefObject<HTMLTextAreaElement | null>): void {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || CSS.supports('field-sizing', 'content')) return;
    box.style.height = 'auto';
    // scrollHeight leaves out the borders, and the box is sized border-box.
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  });
}
