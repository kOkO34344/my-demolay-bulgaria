import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { renderHook } from '@testing-library/react';
import { useEscapeLayer } from '@/components/ui/layerStack';
import { renderWithProviders, screen, waitFor } from '@/test';

function Stacked({ Outer }: { Outer: 'dialog' | 'drawer' }) {
  const [inner, setInner] = useState(false);
  const [outer, setOuter] = useState(true);
  const body = (
    <>
      <button type="button" onClick={() => setInner(true)}>
        Ask
      </button>
      <AlertDialog open={inner} onOpenChange={setInner}>
        <AlertDialogContent>
          <AlertDialogTitle>Inner</AlertDialogTitle>
          <p>Are you sure?</p>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  return (
    <>
      <p>{outer ? 'review open' : 'review closed'}</p>
      {Outer === 'dialog' ? (
        <Dialog open={outer} onOpenChange={setOuter}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>Outer</DialogTitle>
            <DialogDescription>Review</DialogDescription>
            {body}
          </DialogContent>
        </Dialog>
      ) : (
        <Drawer open={outer} onOpenChange={setOuter}>
          <DrawerContent>
            <DrawerTitle>Outer</DrawerTitle>
            <DrawerDescription>Review</DrawerDescription>
            {body}
          </DrawerContent>
        </Drawer>
      )}
    </>
  );
}

describe('Escape with stacked layers', () => {
  for (const outer of ['dialog', 'drawer'] as const) {
    it(`closes only the top layer on a ${outer}`, async () => {
      const { user } = renderWithProviders(<Stacked Outer={outer} />, { persona: null });
      await user.click(await screen.findByRole('button', { name: 'Ask' }));
      expect(await screen.findByRole('alertdialog', { name: 'Inner' })).toBeVisible();

      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(screen.getByRole('dialog', { name: 'Outer' })).toBeVisible();

      expect(screen.getByText('review open')).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(await screen.findByText('review closed')).toBeInTheDocument();
    });
  }

  it('ignores a keystroke that a layer above has already used', () => {
    const top = renderHook(() => useEscapeLayer()).result.current;
    const below = renderHook(() => useEscapeLayer()).result.current;
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    top(event);
    expect(event.defaultPrevented).toBe(false);
    below(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
