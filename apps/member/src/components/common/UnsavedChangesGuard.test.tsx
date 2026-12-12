import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { i18n } from '@/i18n';
import { axeViolations } from '@/test';

import { UnsavedChangesGuard } from './UnsavedChangesGuard';

function renderGuard(dirty: boolean) {
  const router = createMemoryRouter(
    [
      {
        path: '/edit',
        element: (
          <>
            <UnsavedChangesGuard when={dirty} />
            <Link to="/elsewhere">Go elsewhere</Link>
          </>
        ),
      },
      { path: '/elsewhere', element: <p>Elsewhere page</p> },
    ],
    { initialEntries: ['/edit'] },
  );
  const view = render(<RouterProvider router={router} />);
  return { router, user: userEvent.setup(), ...view };
}

describe('UnsavedChangesGuard', () => {
  it('lets the user navigate away freely when nothing is unsaved', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { user, router } = renderGuard(false);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(router.state.location.pathname).toBe('/elsewhere');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks before leaving, and Keep editing cancels the navigation', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { user, router } = renderGuard(true);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    expect(await axeViolations(dialog)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/edit');
  });

  it('Leave proceeds with the navigation', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { user, router } = renderGuard(true);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(router.state.location.pathname).toBe('/elsewhere');
    expect(await screen.findByText('Elsewhere page')).toBeInTheDocument();
  });

  it('shows the Bulgarian wording', async () => {
    await act(() => i18n.changeLanguage('bg'));
    const { user } = renderGuard(true);
    await user.click(screen.getByRole('link', { name: 'Go elsewhere' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Да излезете ли без запазване?' }),
    ).toBeInTheDocument();
    await act(() => i18n.changeLanguage('en'));
  });

  it('asks the browser to confirm unloading only while there are unsaved changes', () => {
    const dirty = renderGuard(true);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    dirty.unmount();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
  });
});
