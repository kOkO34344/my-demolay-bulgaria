import { useCallback } from 'react';

/**
 * Escape closes only the modal layer on top (dialog, alert dialog, sheet, drawer).
 *
 * Radix attaches the Escape listener to the top layer alone, and the layer beneath attaches its own
 * when the top one closes. On a phone that happens while the same keystroke is still being
 * delivered, and the bottom-sheet layer (vaul) received it too, so one Escape closed the
 * confirmation and the review sheet beneath it. Every modal layer therefore passes its Escape
 * through this handler: the first layer to act on a keystroke marks it as used, and a layer that
 * sees a keystroke already used leaves it alone.
 */
const used = new WeakSet<Event>();

type EscapeHandler = ((event: KeyboardEvent) => void) | undefined;

/** Pass the result to the `onEscapeKeyDown` of Radix's Content; `own` is the caller's own handler. */
export function useEscapeLayer(own?: EscapeHandler): (event: KeyboardEvent) => void {
  return useCallback(
    (event: KeyboardEvent) => {
      if (used.has(event)) {
        event.preventDefault();
        return;
      }
      own?.(event);
      if (!event.defaultPrevented) used.add(event);
    },
    [own],
  );
}
