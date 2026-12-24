import { useEffect, type RefObject } from 'react';

/**
 * Closes a menu or popover when the person presses outside it or presses Escape. `inside` holds
 * both the button that opens it and the layer itself, so pressing the button is not "outside".
 */
export function useDismiss(
  open: boolean,
  inside: RefObject<HTMLElement | null>,
  onDismiss: (how: 'outside' | 'escape') => void,
): void {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !inside.current?.contains(event.target)) onDismiss('outside');
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss('escape');
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, inside, onDismiss]);
}
