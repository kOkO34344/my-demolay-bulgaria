import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import MorePage from './MorePage';

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname + location.search}</p>;
}

function renderMore(persona: 'active_member' | 'parent' = 'active_member') {
  return renderWithProviders(
    <Routes>
      <Route path="/more" element={<MorePage />} />
      <Route path="/search" element={<Where />} />
    </Routes>,
    { route: '/more', persona },
  );
}

describe('MorePage', () => {
  it('opens with a labelled search form that navigates to the search page', async () => {
    const { user } = renderMore();
    const form = screen.getByRole('search', { name: 'Search from the menu' });
    await user.type(within(form).getByRole('searchbox'), 'welcome{Enter}');
    expect(await screen.findByTestId('where')).toHaveTextContent('/search?q=welcome');
  });

  it('lists the Help entry in an Account section for everyone who may raise a ticket', () => {
    renderMore();
    const heading = screen.getByRole('heading', { level: 2, name: 'Account' });
    const section = heading.closest('section') as HTMLElement;
    expect(within(section).getByRole('link', { name: /Help/ })).toHaveAttribute(
      'href',
      '/helpdesk',
    );
    expect(within(section).queryByRole('link', { name: /Profile/ })).not.toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderMore();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
