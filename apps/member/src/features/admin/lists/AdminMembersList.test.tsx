import { describe, expect, it, vi } from 'vitest';

import type * as AuthModule from '@/auth';
import { renderWithProviders, screen, within } from '@/test';

import { AdminMembersList } from './AdminMembersList';

// Members need `member.access.manage` both for the route and for the roster itself, so a viewer who
// reads the roster but fails the route check cannot be built from grants. The route check is
// stubbed instead, which is the one thing under test.
vi.mock('@/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthModule>();
  return {
    ...actual,
    usePolicy: () => {
      const policy = actual.usePolicy();
      return {
        ...policy,
        canAccessRoute: (id: Parameters<typeof policy.canAccessRoute>[0]) =>
          id !== 'members' && id !== 'verification' && policy.canAccessRoute(id),
      };
    },
  };
});

describe('AdminMembersList', () => {
  it('shows names as plain text and no verification shortcut when the routes are not allowed', async () => {
    renderWithProviders(<AdminMembersList />, { persona: 'sysadmin' });
    const table = await screen.findByRole('table', { name: 'Members of all chapters' });
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    expect(within(table).queryAllByRole('link')).toHaveLength(0);
    expect(screen.queryByRole('link', { name: /Pending verification/ })).not.toBeInTheDocument();
  });
});
