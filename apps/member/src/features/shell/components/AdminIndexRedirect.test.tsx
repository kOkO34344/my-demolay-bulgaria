import { useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import type { DemoPersonaId } from '@/domain';
import { renderWithProviders, screen } from '@/test';

import { AdminIndexRedirect } from './AdminIndexRedirect';

function Landing() {
  const { pathname } = useLocation();
  return <p>{`landed on ${pathname}`}</p>;
}

function renderIndex(persona: DemoPersonaId) {
  return renderWithProviders(<AdminIndexRedirect />, {
    route: '/admin',
    path: '/admin',
    persona,
    routes: [{ path: '/admin/:section', element: <Landing /> }],
  });
}

describe('AdminIndexRedirect', () => {
  it('sends the system administrator to Members', async () => {
    renderIndex('sysadmin');
    expect(await screen.findByText('landed on /admin/members')).toBeInTheDocument();
  });

  it('sends the national coordinator to Roles, the first tab it may open', async () => {
    renderIndex('national_coordinator');
    expect(await screen.findByText('landed on /admin/roles')).toBeInTheDocument();
  });

  it('shows the inline permission-denied page when the subject has no tab', async () => {
    renderIndex('active_member');
    expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
    expect(screen.queryByText(/landed on/)).not.toBeInTheDocument();
  });
});
