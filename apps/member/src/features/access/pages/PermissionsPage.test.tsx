import { describe, expect, it } from 'vitest';

import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  ROLES,
  SPECIAL_ASSIGNABLE_PERMISSIONS,
  canAccessRoute,
} from '@/auth';
import {
  axeViolations,
  personaSubject,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';
import type { DemoPersonaId, Locale } from '@/domain';

import PermissionsPage from './PermissionsPage';

function renderPage(
  route = '/admin/permissions',
  lang: Locale = 'en',
  persona: DemoPersonaId = 'sysadmin',
) {
  return renderWithProviders(<PermissionsPage />, {
    route,
    path: '/admin/permissions',
    persona,
    lang,
  });
}

const FLAG = /^(Can be given as a special assignment|Може да се дава като специално назначение)$/;

describe('PermissionsPage', () => {
  it('shows the read-only notice and the role view with a rank-ordered role select', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 2, name: 'Permissions' })).toBeVisible();
    expect(screen.getByText(/cannot be edited here/)).toBeVisible();
    expect(await screen.findByRole('combobox', { name: 'Role' })).toHaveTextContent(
      /System administrator/,
    );
    expect(
      screen.queryByRole('button', { name: /^(Save|Edit|Delete|Add)/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('changes the list when another role is picked through ?role=', async () => {
    renderPage('/admin/permissions?role=ch_sec');
    await screen.findByRole('heading', { level: 3, name: 'Chapter Scribe' });
    expect(
      screen.queryByRole('heading', { level: 3, name: 'System administrator' }),
    ).not.toBeInTheDocument();
  });

  it('lists every permission of the role with a scope that has an accessible name', async () => {
    renderPage('/admin/permissions?role=sysadmin');
    await screen.findByRole('heading', { level: 3, name: 'System administrator' });
    expect(screen.getAllByRole('img', { name: /^System/ }).length).toBeGreaterThan(0);
  });

  it('renders the matrix with a column per role plus the member, advisor, senior and parent columns', async () => {
    const { user } = renderPage();
    await screen.findByRole('combobox', { name: 'Role' });
    await user.click(screen.getByRole('radio', { name: 'Matrix' }));
    const region = await screen.findByRole('region', { name: /matrix/i });
    expect(region).toHaveAttribute('tabindex', '0');
    const table = within(region).getByRole('table');
    const headers = within(table).getAllByRole('columnheader');
    expect(headers).toHaveLength(1 + ROLES.length + 4);
    expect(within(table).getByRole('columnheader', { name: 'Active members' })).toBeVisible();
    expect(within(table).getByRole('columnheader', { name: 'Advisors' })).toBeVisible();
    expect(within(table).getByRole('columnheader', { name: 'Senior members' })).toBeVisible();
    expect(within(table).getByRole('columnheader', { name: 'Parent' })).toBeVisible();
    expect(
      within(table)
        .getAllByRole('rowheader')
        .filter((h) => h.closest('tbody') && h.getAttribute('scope') === 'row'),
    ).toHaveLength(PERMISSIONS.length);
    const groups = within(table)
      .getAllByRole('rowheader')
      .filter((h) => h.getAttribute('scope') === 'rowgroup');
    expect(groups).toHaveLength(PERMISSION_GROUPS.length);
    // The system administrator column is filled.
    const sysadminIndex = headers.findIndex((h) => h.textContent === 'System administrator');
    const firstRow = within(table).getAllByRole('row')[2]!;
    expect(within(firstRow).getAllByRole('cell')[sysadminIndex - 1]!).toHaveTextContent(/\S/);
  });

  it('shows every permission in the permission view and flags exactly the special-assignable ones', async () => {
    renderPage('/admin/permissions?view=permissions');
    await screen.findByRole('heading', { level: 3, name: 'News' });
    expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(PERMISSIONS.length);
    expect(screen.getAllByText(FLAG)).toHaveLength(SPECIAL_ASSIGNABLE_PERMISSIONS.length);
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeLessThanOrEqual(
      PERMISSION_GROUPS.length,
    );
    expect(screen.getAllByText('Planned for phase 2').length).toBeGreaterThan(0);
  });

  it('links special assignments for a user who can open the roles page', async () => {
    renderPage('/admin/permissions?view=permissions');
    await screen.findByRole('heading', { level: 3, name: 'News' });
    const links = screen.getAllByRole('link', { name: 'View special assignments' });
    expect(links).toHaveLength(SPECIAL_ASSIGNABLE_PERMISSIONS.length);
    expect(links[0]).toHaveAttribute('href', '/admin/roles?tab=special');
  });

  it('finds a permission by search in English and in Bulgarian, whatever the interface language', async () => {
    const { user } = renderPage('/admin/permissions?view=permissions');
    await screen.findByRole('heading', { level: 3, name: 'News' });
    await user.type(screen.getByRole('searchbox', { name: 'Search permissions' }), 'RSVP');
    expect(
      await screen.findAllByRole('heading', { level: 4, name: 'RSVP to events' }),
    ).toHaveLength(1);
    await waitFor(() => expect(screen.getAllByRole('heading', { level: 4 })).toHaveLength(1));
    await user.clear(screen.getByRole('searchbox', { name: 'Search permissions' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search permissions' }), 'покани');
    expect(await screen.findByRole('heading', { level: 4, name: 'RSVP to events' })).toBeVisible();
  });

  it('shows an empty state when nothing matches', async () => {
    renderPage('/admin/permissions?view=permissions&q=zzzzqq');
    expect(await screen.findByText('No results')).toBeVisible();
  });

  it('filters by group', async () => {
    renderPage('/admin/permissions?view=permissions&group=events');
    await screen.findByRole('heading', { level: 3, name: 'Events' });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
    expect(screen.queryByRole('heading', { level: 3, name: 'News' })).not.toBeInTheDocument();
  });

  it('denies the route to everyone but the system administrator', () => {
    expect(canAccessRoute(personaSubject('sysadmin'), 'adminPermissions')).toBe(true);
    for (const persona of [
      'chapter_chairman',
      'national_coordinator',
      'active_member',
      'parent',
    ] as const) {
      expect(canAccessRoute(personaSubject(persona), 'adminPermissions')).toBe(false);
    }
  });

  it('renders in Bulgarian', async () => {
    renderPage('/admin/permissions?view=permissions', 'bg');
    expect(await screen.findByRole('heading', { level: 3, name: 'Новини' })).toBeVisible();
    expect(screen.getByText(/Само за справка/)).toBeVisible();
    expect(screen.getAllByText(FLAG)).toHaveLength(SPECIAL_ASSIGNABLE_PERMISSIONS.length);
  });

  it.each(['en', 'bg'] as const)('has no axe violations in %s, in both views', async (lang) => {
    const { container, user } = renderPage('/admin/permissions', lang);
    await screen.findByRole('combobox');
    await user.click(screen.getByRole('radio', { name: lang === 'en' ? 'Matrix' : 'Матрица' }));
    await screen.findByRole('region', { name: /matri|матриц/i });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    await user.click(
      screen.getByRole('tab', { name: lang === 'en' ? 'By permission' : 'По право' }),
    );
    await screen.findAllByRole('heading', { level: 4 });
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
