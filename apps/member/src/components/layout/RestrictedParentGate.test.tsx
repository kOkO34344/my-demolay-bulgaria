import { Route, Routes, useLocation } from 'react-router';
import { describe, expect, it } from 'vitest';

import { DEMO_PERSONA_DEFINITIONS } from '@/auth/demoPersonas';
import { RestrictedParentGate } from '@/components/layout/RestrictedParentGate';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { axeViolations, renderWithProviders, screen } from '@/test';

const PARENT = DEMO_USER_IDS.parent;
const [CHILD] = DEMO_PERSONA_DEFINITIONS.parent.linkedMemberIds;

function Where() {
  const { pathname, search } = useLocation();
  return <p>{`app at ${pathname}${search}`}</p>;
}

function renderApp(route: string, persona: 'parent' | 'active_member' = 'parent') {
  return renderWithProviders(
    <RestrictedParentGate>
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
    </RestrictedParentGate>,
    { route, persona },
  );
}

/** The demo parent waits for approval; the linked child is under 14 and waits too. */
function makeRestricted() {
  db.update('users', PARENT, { status: 'pending' }, 'user');
  db.update('users', CHILD!, { status: 'pending' }, 'user');
  db.update('members', CHILD!, (m) => ({
    ...m,
    private: { ...m.private, birthDate: '2015-03-03' },
  }));
}

describe('RestrictedParentGate', () => {
  it('lets an ordinary member through to the app', async () => {
    renderApp('/events', 'active_member');
    expect(await screen.findByText('app at /events')).toBeInTheDocument();
  });

  it.each(['/', '/events', '/news', '/profile', '/admin', '/welcome', '/welcome?step=confirm'])(
    'sends a pending parent from %s to the parent screen',
    async (route) => {
      makeRestricted();
      renderApp(route);
      expect(
        await screen.findByRole('heading', { level: 1, name: "Your child's consent" }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/^app at /)).not.toBeInTheDocument();
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    },
  );

  it('shows the child, the consent box and sign out, and nothing else', async () => {
    makeRestricted();
    const { container } = renderApp('/welcome?step=parent-consent');
    expect(await screen.findByRole('button', { name: 'Give consent' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    // Only the legal documents, in a new tab; no navigation.
    for (const link of screen.getAllByRole('link')) {
      expect(link.getAttribute('href')).toMatch(/^\/legal\//);
      expect(link).toHaveAttribute('target', '_blank');
    }
    expect(await axeViolations(container)).toEqual([]);
  });
});
