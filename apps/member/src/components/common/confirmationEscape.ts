/**
 * Escape pressed inside a confirmation belongs to the confirmation, never to the drawer or dialog it
 * was opened from. Radix gives the key to the topmost layer only, but a layer that has just opened is
 * not yet registered as the topmost one: for some tens of milliseconds (longer on a slow phone) the
 * drawer behind still answered, closed, and took the confirmation with it.
 *
 * The overlay behind passes `leaveEscapeToConfirmation` as its `onEscapeKeyDown`; the confirmation
 * closes itself when it sees a key that was left to it.
 */
const left = new WeakSet<Event>();

export function leaveEscapeToConfirmation(event: KeyboardEvent): void {
  if (!(event.target instanceof Element) || !event.target.closest('[role="alertdialog"]')) return;
  event.preventDefault();
  left.add(event);
}

export const wasLeftToConfirmation = (event: Event): boolean => left.has(event);
