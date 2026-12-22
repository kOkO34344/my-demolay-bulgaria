import { useCallback, useRef, type RefObject } from 'react';

/**
 * Returns focus to whatever had it when a dialog, sheet or drawer opened (WCAG 2.4.3).
 *
 * Radix only restores focus to its own `Trigger`. Our overlays are mostly opened from app state
 * (a roster row through `?member=`, a menu item, a card button), so without this, closing one left
 * focus on `<body>` and keyboard users had to start again from the top of the page.
 *
 * Pass both handlers to the overlay's Content. A caller with its own `onOpenAutoFocus` calls this
 * one first. If the element is gone by the time the overlay closes (the action removed it, like a
 * revoked invitation leaving the list) and nothing else took the focus, it goes to the page heading.
 *
 * `fallback` is used when nothing but `<body>` has focus as the overlay opens: an overlay that
 * replaces another one (a loading dialog swapped for the loaded form) opens after its predecessor
 * took focus away with it, so the caller passes the opener it recorded itself.
 *
 * `opener` always wins while it is on the page: for an overlay opened from inside another one (a
 * confirmation that leads to a result), where the element with focus disappears with the first.
 */
export function useReturnFocus(
  fallback?: HTMLElement | null,
  opener?: RefObject<HTMLElement | null>,
) {
  const returnTo = useRef<HTMLElement | null>(null);

  // Radix fires the open event before it moves focus, so the opener still has it here.
  const onOpenAutoFocus = useCallback(() => {
    const active = document.activeElement;
    returnTo.current =
      active instanceof HTMLElement && active !== document.body ? active : (fallback ?? null);
  }, [fallback]);

  const onCloseAutoFocus = useCallback(
    (event: Event) => {
      const target = opener?.current?.isConnected ? opener.current : returnTo.current;
      returnTo.current = null;
      if (target?.isConnected) {
        event.preventDefault();
        target.focus();
        return;
      }
      const heading = document.querySelector<HTMLElement>('[data-page-heading]');
      if (heading && (!document.activeElement || document.activeElement === document.body)) {
        event.preventDefault();
        heading.focus({ preventScroll: true });
      }
    },
    [opener],
  );

  return { onOpenAutoFocus, onCloseAutoFocus };
}
