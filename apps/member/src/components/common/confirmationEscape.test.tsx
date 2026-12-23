import { describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import type * as Hooks from '@/lib/hooks';
import { fireEvent, renderWithProviders, screen } from '@/test';

import { leaveEscapeToConfirmation, wasLeftToConfirmation } from './confirmationEscape';
import { ResponsiveDialog } from './ResponsiveDialog';
import { SideDrawer } from './SideDrawer';

/**
 * jsdom runs every effect before the next event, so the moment in which the drawer still answers for
 * a confirmation cannot happen here: e2e/dialog-focus.spec.ts covers it in a real browser. These
 * tests hold the rule itself: a key from inside a confirmation never closes what is behind it.
 */
const viewport = vi.hoisted(() => ({ desktop: true }));
vi.mock('@/lib/hooks', async (importActual) => ({
  ...(await importActual<typeof Hooks>()),
  useIsDesktop: () => viewport.desktop,
}));

const OVERLAYS = { SideDrawer, ResponsiveDialog };

describe.each([
  ['SideDrawer', true],
  ['SideDrawer', false],
  ['ResponsiveDialog', true],
  ['ResponsiveDialog', false],
] as const)('%s (desktop: %s)', (name, desktop) => {
  const Overlay = OVERLAYS[name];

  it('ignores Escape from a confirmation and closes on its own', async () => {
    viewport.desktop = desktop;
    const onOpenChange = vi.fn();
    renderWithProviders(
      <>
        <Overlay open onOpenChange={onOpenChange} title="Behind">
          <Button>Inside</Button>
        </Overlay>
        <div role="alertdialog" aria-label="On top">
          <Button>Cancel</Button>
        </div>
      </>,
      { persona: null },
    );
    const cancel = await screen.findByRole('button', { name: 'Cancel', hidden: true });
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Inside' }), { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false);
  });
});

describe('leaveEscapeToConfirmation', () => {
  it('marks only the keys it left to a confirmation', () => {
    const root = document.createElement('div');
    root.innerHTML = '<button>out</button><div role="alertdialog"><button>in</button></div>';
    const [outside, inside] = [...root.querySelectorAll('button')];
    const press = (target: Element | undefined) => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      target?.addEventListener('keydown', leaveEscapeToConfirmation as EventListener);
      target?.dispatchEvent(event);
      return event;
    };
    const left = press(inside);
    expect(left.defaultPrevented).toBe(true);
    expect(wasLeftToConfirmation(left)).toBe(true);
    const kept = press(outside);
    expect(kept.defaultPrevented).toBe(false);
    expect(wasLeftToConfirmation(kept)).toBe(false);
  });
});
