import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { Button } from '@/components/ui/button';
import type * as Hooks from '@/lib/hooks';
import { renderWithProviders, screen, waitFor } from '@/test';

import { ConfirmDialog } from './ConfirmDialog';
import { ResponsiveDialog } from './ResponsiveDialog';
import { SideDrawer } from './SideDrawer';

/**
 * Overlays opened from app state (not from their own Trigger) take focus while open and give it back
 * to the opener when they close. The desktop branch (Radix Dialog and Sheet) runs end to end here.
 * The phone branch (vaul sheet) only checks that focus moves in: vaul unmounts after a CSS transition
 * that jsdom never fires, so its close path is covered in a real browser by e2e/dialog-focus.spec.ts.
 */

const viewport = vi.hoisted(() => ({ desktop: true }));
vi.mock('@/lib/hooks', async (importActual) => ({
  ...(await importActual<typeof Hooks>()),
  useIsDesktop: () => viewport.desktop,
}));

type Kind = 'dialog' | 'drawer' | 'confirm';

function Harness({ kind }: { kind: Kind }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open from state</Button>
      {kind === 'dialog' ? (
        <ResponsiveDialog open={open} onOpenChange={setOpen} title="Edit resource">
          <label>
            Title <input />
          </label>
        </ResponsiveDialog>
      ) : null}
      {kind === 'drawer' ? (
        <SideDrawer open={open} onOpenChange={setOpen} title="Plamen Todorov">
          <p>Account status, roles and history.</p>
        </SideDrawer>
      ) : null}
      {kind === 'confirm' ? (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Suspend Plamen?"
          confirmLabel="Suspend"
          onConfirm={vi.fn()}
        />
      ) : null}
    </>
  );
}

describe.each<[Kind, 'dialog' | 'alertdialog']>([
  ['dialog', 'dialog'],
  ['drawer', 'dialog'],
  ['confirm', 'alertdialog'],
])('%s opened from state', (kind, role) => {
  it('moves focus inside while open and returns it to the opener on Escape', async () => {
    viewport.desktop = true;
    const { user } = renderWithProviders(<Harness kind={kind} />, { persona: null });
    const opener = screen.getByRole('button', { name: 'Open from state' });

    await user.click(opener);
    const overlay = await screen.findByRole(role);
    await waitFor(() => expect(overlay).toContainElement(document.activeElement as HTMLElement));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole(role)).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });
});

describe.each<Kind>(['dialog', 'drawer'])('%s as a phone sheet', (kind) => {
  it('moves focus into the sheet when it opens', async () => {
    viewport.desktop = false;
    const { user } = renderWithProviders(<Harness kind={kind} />, { persona: null });
    await user.click(screen.getByRole('button', { name: 'Open from state' }));
    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveAttribute('data-vaul-drawer');
    await waitFor(() => expect(sheet).toContainElement(document.activeElement as HTMLElement));
  });
});
