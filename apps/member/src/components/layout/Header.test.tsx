import { useLocation } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { Header } from './Header';

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

const original = window.matchMedia.bind(window);

/** Reports `(min-width: Npx)` as true when N <= width. */
function setViewport(width: number) {
  window.matchMedia = (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? Number(min[1]) <= width : false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    } as MediaQueryList;
  };
}

afterEach(() => {
  window.matchMedia = original;
});

describe('Header search', () => {
  it('shows the full labelled field at 1280 px and submits to the search page', async () => {
    setViewport(1280);
    const { user } = renderWithProviders(
      <>
        <Header />
        <Where />
      </>,
      { route: '/news' },
    );
    expect(screen.getByRole('search', { name: 'Site search' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open search' })).not.toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: /Search news/ }), 'welcome{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/search?q=welcome');
  });

  it('shows an icon button at 768 px that expands the field, and Escape collapses it with focus back', async () => {
    setViewport(768);
    const { user } = renderWithProviders(<Header />, { route: '/news' });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open search' }));
    const field = screen.getByRole('searchbox', { name: /Search news/ });
    expect(field).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    await screen.findByRole('button', { name: 'Open search' });
    expect(screen.getByRole('button', { name: 'Open search' })).toHaveFocus();
  });

  it('collapses when the empty field loses focus', async () => {
    setViewport(768);
    const { user } = renderWithProviders(<Header />, { route: '/news' });
    await user.click(screen.getByRole('button', { name: 'Open search' }));
    await user.tab({ shift: true });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('is not shown on the search page, which has its own form', () => {
    setViewport(1280);
    renderWithProviders(<Header />, { route: '/search' });
    expect(screen.queryByRole('search')).not.toBeInTheDocument();
  });

  it('has no axe violations in either layout', async () => {
    for (const width of [768, 1280]) {
      setViewport(width);
      const { container, unmount } = renderWithProviders(<Header />, { route: '/news' });
      expect(summarizeViolations(await axeViolations(container))).toEqual([]);
      unmount();
    }
  });
});
