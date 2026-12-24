import { flushSync } from 'react-dom';

/**
 * Applies a change at once, then puts the keyboard on what it made or on what took the place of
 * what it removed. Without this, focus is left on a control that is gone and falls to the top of
 * the page. Call it from an event handler.
 */
export function thenFocus(change: () => void, find: () => HTMLElement | null | undefined): void {
  flushSync(change);
  find()?.focus();
}
