import { useCallback, useRef } from 'react';

/**
 * Returns focus to whatever had it when a dialog, sheet or drawer opened (WCAG 2.4.3).
 *
 * Radix only restores focus to its own `Trigger`. Our overlays are mostly opened from app state
 * (a roster row through `?member=`, a menu item, a card button), so without this, closing one left
 * focus on `<body>` and keyboard users had to start again from the top of the page.
 *
 * Pass both handlers to the overlay's Content. A caller with its own `onOpenAutoFocus` calls this
 * one first. If the element is gone by the time the overlay closes (the action removed it),
 * Radix's default applies.
 */
export function useReturnFocus() {
  const returnTo = useRef<HTMLElement | null>(null);

  // Radix fires the open event before it moves focus, so the opener still has it here.
  const onOpenAutoFocus = useCallback(() => {
    const active = document.activeElement;
    returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }, []);

  const onCloseAutoFocus = useCallback((event: Event) => {
    const target = returnTo.current;
    returnTo.current = null;
    if (target?.isConnected) {
      event.preventDefault();
      target.focus();
    }
  }, []);

  return { onOpenAutoFocus, onCloseAutoFocus };
}
