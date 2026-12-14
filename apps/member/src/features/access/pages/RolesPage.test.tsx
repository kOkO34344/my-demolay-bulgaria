import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { auditEntries, notificationsOf } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  fireEvent,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import RolesPage from './RolesPage';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

type Utils = ReturnType<typeof renderWithProviders>;

function renderPage(
  route = '/admin/roles',
  lang: 'en' | 'bg' = 'en',
  persona: DemoPersonaId = 'sysadmin',
) {
  return renderWithProviders(<RolesPage />, { route, path: '/admin/roles', persona, lang });
}

/** The data rows of the first table (the header row is skipped). */
async function tableRows() {
  const table = await screen.findByRole('table');
  return within(table).getAllByRole('row').slice(1);
}

const openRoles = () => db.count('roleAssignments', (a) => a.endedAt === null);

function rowFor(rows: HTMLElement[], text: string | RegExp): HTMLElement {
  const row = rows.find((r) =>
    typeof text === 'string' ? r.textContent?.includes(text) : text.test(r.textContent ?? ''),
  );
  if (!row) throw new Error(`No row with ${String(text)}`);
  return row;
}

async function chooseOption(user: Utils['user'], field: string | RegExp, option: string) {
  const dialog = within(screen.getByRole('dialog'));
  await user.click(dialog.getByRole('combobox', { name: field }));
  await user.click(await screen.findByRole('option', { name: option }));
}

/** Searches the member picker of a dialog and chooses the first match with this name. */
async function pickMember(user: Utils['user'], label: string, search: string, name: RegExp) {
  const dialog = within(screen.getByRole('dialog'));
  await user.type(dialog.getByLabelText(label), search);
  const results = await dialog.findByRole('list', { name: `${label}: matching members` });
  await user.click(await within(results).findByRole('button', { name }));
}

function fill(label: string | RegExp, value: string) {
  fireEvent.change(within(screen.getByRole('dialog')).getByLabelText(label), {
    target: { value },
  });
}

describe('RolesPage assignments', () => {
  it('lists every open role with the badges and announces the count', async () => {
    renderPage();
    const rows = await tableRows();
    expect(rows).toHaveLength(openRoles());
    expect(screen.getByText(`${openRoles()} role assignments`)).toHaveAttribute('role', 'status');
    const secretary = rowFor(rows, 'Chapter Secretary');
    expect(within(secretary).getByText('From position mapping')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign role' })).toBeEnabled();
  });

  it('filters by name and role, clears the filters and shows ended roles', async () => {
    const { user } = renderPage();
    await tableRows();
    await user.type(screen.getByRole('searchbox', { name: 'Search by member name' }), 'zzz-nobody');
    expect(await screen.findByText('No results')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(async () => expect(await tableRows()).toHaveLength(openRoles()));

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'Chapter Chairman' }));
    await waitFor(async () => expect(await tableRows()).toHaveLength(3));

    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'All roles' }));
    await waitFor(async () => expect(await tableRows()).toHaveLength(openRoles()));
    await user.click(screen.getByRole('checkbox', { name: 'Show ended roles' }));
    expect(await screen.findByRole('columnheader', { name: 'Ended' })).toBeInTheDocument();
  });

  it('a role from a position has no End button; the administrator’s own row is disabled with the reason', async () => {
    renderPage();
    const rows = await tableRows();
    const officer = rowFor(rows, 'Chapter Secretary');
    expect(
      within(officer).queryByRole('button', { name: /^End the role/ }),
    ).not.toBeInTheDocument();
    expect(within(officer).getByText(/Comes from the position/)).toBeInTheDocument();
    const own = rows.find((r) => within(r).queryByText('System administrator'));
    expect(own).toBeDefined();
    const end = within(own as HTMLElement).getByRole('button', { name: /^End the role/ });
    expect(end).toBeDisabled();
    expect(end).toHaveAccessibleDescription('You cannot change your own roles.');
  });

  it('assigns a role: the picker shows no email, the row appears as Manual, audit and notification follow', async () => {
    const { user } = renderPage();
    await tableRows();
    await user.click(screen.getByRole('button', { name: 'Assign role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Assign a role' });
    await user.type(within(dialog).getByLabelText('Member'), 'a');
    const results = await within(dialog).findByRole('list', { name: /matching members/ });
    expect(results.textContent).not.toMatch(/@/);
    expect(within(results).queryByRole('button', { name: /Parent/ })).not.toBeInTheDocument();
    const member = db.require('members', 'u-s07', 'member');
    await user.clear(within(dialog).getByLabelText('Member'));
    await pickMember(user, 'Member', member.displayName.en, new RegExp(member.displayName.en));
    await chooseOption(user, /^Role/, 'Chapter Treasurer');
    expect(within(dialog).getByRole('combobox', { name: /^Scope/ })).toHaveTextContent('Chapter');
    await chooseOption(user, /^Chapter/, 'Sveta Sofia Chapter');
    fill(/^Reason/, 'Covers the Treasurer for the autumn term.');
    await user.click(within(dialog).getByRole('button', { name: 'Assign role' }));
    expect(await screen.findByText('Role assigned')).toBeInTheDocument();
    const stored = db.find('roleAssignments', (a) => a.userId === 'u-s07' && a.role === 'ch_treas');
    expect(stored).toHaveLength(1);
    expect(stored[0]?.source).toBe('manual');
    expect(auditEntries('role.assigned', 'u-s07')).toHaveLength(1);
    expect(notificationsOf('u-s07')[0]?.category).toBe('chapter');
    await waitFor(async () => expect(await tableRows()).toHaveLength(openRoles()));
    const row = rowFor(await tableRows(), member.displayName.en);
    expect(within(row).getByText('Chapter Treasurer')).toBeInTheDocument();
    expect(within(row).getByText('Assigned manually')).toBeInTheDocument();
  });

  it('shows the duplicate-role error under the role field', async () => {
    const { user } = renderPage();
    await tableRows();
    const assignOnce = async () => {
      await user.click(screen.getByRole('button', { name: 'Assign role' }));
      await screen.findByRole('dialog', { name: 'Assign a role' });
      const member = db.require('members', 'u-s07', 'member');
      await pickMember(user, 'Member', member.displayName.en, new RegExp(member.displayName.en));
      await chooseOption(user, /^Role/, 'Chapter Treasurer');
      await chooseOption(user, /^Chapter/, 'Sveta Sofia Chapter');
      fill(/^Reason/, 'Covers the Treasurer for the autumn term.');
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Assign role' }),
      );
    };
    await assignOnce();
    await screen.findByText('Role assigned');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await assignOnce();
    const dialog = screen.getByRole('dialog');
    expect(
      await within(dialog).findByText(
        'This person already holds this role. End it first to change the scope.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: /^Role/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(
      db.find('roleAssignments', (a) => a.userId === 'u-s07' && a.role === 'ch_treas'),
    ).toHaveLength(1);
  });

  it('ends a manual role with a reason', async () => {
    const { user } = renderPage();
    await tableRows();
    const manual = db.require('roleAssignments', 'ra-u-v03-ch_sec', 'role');
    const name = db.require('members', manual.userId, 'member').displayName.en;
    const target = rowFor(await tableRows(), name);
    await user.click(within(target).getByRole('button', { name: /^End the role/ }));
    const dialog = await screen.findByRole('dialog', { name: 'End this role' });
    expect(within(dialog).getByText(/notified/)).toBeInTheDocument();
    fill(/^Reason/, 'ok');
    await user.click(within(dialog).getByRole('button', { name: 'End role' }));
    expect(await within(dialog).findByText('Use at least 5 characters.')).toBeInTheDocument();
    fill(/^Reason/, 'The term has ended.');
    await user.click(within(dialog).getByRole('button', { name: 'End role' }));
    expect(await screen.findByText('Role ended')).toBeInTheDocument();
    expect(db.get('roleAssignments', 'ra-u-v03-ch_sec')?.endedAt).not.toBeNull();
    expect(auditEntries('role.removed', manual.userId)).toHaveLength(1);
  });
});

describe('RolesPage special permissions', () => {
  it('lists the active and scheduled ones; the toggle adds expired and revoked', async () => {
    const { user } = renderPage('/admin/roles?tab=special');
    const rows = await tableRows();
    expect(rows).toHaveLength(2);
    expect(within(rowFor(rows, 'Upload resources')).getByText('Active')).toBeInTheDocument();
    expect(within(rowFor(rows, 'Create announcements')).getByText('Scheduled')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Show expired and revoked' }));
    await waitFor(async () => expect(await tableRows()).toHaveLength(4));
    expect(screen.getByText('Revoked')).toBeInTheDocument();
    expect(screen.queryByText(/approver/i)).not.toBeInTheDocument();
  });

  it('grants a 30-day permission with an approver, then revokes it', async () => {
    const { user } = renderPage('/admin/roles?tab=special');
    await tableRows();
    await user.click(screen.getByRole('button', { name: 'Grant special permission' }));
    const dialog = await screen.findByRole('dialog', { name: 'Grant a special permission' });
    const target = db.require('members', 'u-s05', 'member');
    await pickMember(user, 'Member', target.displayName.en, new RegExp(target.displayName.en));
    await user.click(within(dialog).getByRole('combobox', { name: /^Permission/ }));
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(10);
    await user.click(screen.getByRole('option', { name: 'Create events' }));
    await chooseOption(user, /^Chapter/, 'Sveta Sofia Chapter');
    await user.click(within(dialog).getByRole('button', { name: '30 days' }));
    const approver = db.require('members', 'u-advisor', 'member');
    await pickMember(
      user,
      'Approver',
      approver.displayName.en,
      new RegExp(approver.displayName.en),
    );
    fill(/^Reason/, 'Organising the charity run with the Almoner.');
    await user.click(within(dialog).getByRole('button', { name: 'Grant permission' }));
    expect(await screen.findByText('Special permission granted')).toBeInTheDocument();
    const created = db.find(
      'specialAssignments',
      (s) => s.userId === 'u-s05' && s.permission === 'event.create',
    );
    expect(created.some((s) => s.approverId === 'u-advisor' && s.revokedAt === null)).toBe(true);
    const rows = await tableRows();
    const row = rowFor(rows, 'Create events');
    expect(within(row).getByText('Active')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: /^Revoke Create events/ }));
    const revoke = await screen.findByRole('dialog', { name: 'Revoke this permission' });
    fill(/^Reason/, 'The run was cancelled.');
    await user.click(within(revoke).getByRole('button', { name: 'Revoke permission' }));
    expect(await screen.findByText('Special permission revoked')).toBeInTheDocument();
    expect(auditEntries('special_assignment.revoked', 'u-s05')).toHaveLength(1);
  });

  it('blocks a window of 181 days in the form', async () => {
    const { user } = renderPage('/admin/roles?tab=special&dialog=special');
    const dialog = await screen.findByRole('dialog', { name: 'Grant a special permission' });
    fill(/^Start date/, '2027-01-10');
    fill(/^Start time/, '09:00');
    fill(/^End date/, '2027-07-10');
    fill(/^End time/, '09:00');
    await user.click(within(dialog).getByRole('button', { name: 'Grant permission' }));
    expect(
      await within(dialog).findByText('The permission may last at most 180 days.'),
    ).toBeInTheDocument();
    expect(db.list('specialAssignments')).toHaveLength(4);
  });

  it('the approver picker lists only advisors and seniors, never the target or the administrator', async () => {
    const { user } = renderPage('/admin/roles?tab=special&dialog=special');
    const dialog = await screen.findByRole('dialog', { name: 'Grant a special permission' });
    const target = db.require('members', 'u-advisor', 'member');
    await pickMember(user, 'Member', target.displayName.en, new RegExp(target.displayName.en));
    await user.type(within(dialog).getByLabelText('Approver'), 'a');
    const results = await within(dialog).findByRole('list', {
      name: 'Approver: matching members',
    });
    const names = within(results)
      .getAllByRole('button')
      .map((b) => b.textContent ?? '');
    expect(names.length).toBeGreaterThan(0);
    const advisors = db
      .list('members')
      .filter((m) => m.memberType === 'advisor' || m.memberType === 'senior')
      .map((m) => m.displayName.en);
    for (const name of names) expect(advisors.some((a) => name.startsWith(a))).toBe(true);
    expect(names.some((n) => n.startsWith(target.displayName.en))).toBe(false);
    expect(
      names.some((n) => n.startsWith(db.require('members', 'u-admin', 'member').displayName.en)),
    ).toBe(false);
  });
});

describe('RolesPage read-only views', () => {
  it('the chairman sees only ch-1 rows, no actions, no reason column and no dialog', async () => {
    renderPage('/admin/roles?dialog=assign', 'en', 'chapter_chairman');
    const rows = await tableRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const name = within(row).getAllByRole('cell')[0]?.textContent ?? '';
      expect(name).toContain('Sveta Sofia Chapter');
    }
    expect(screen.getByText(/You can see role holders in your scope/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign role' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^End the role/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Reason' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Assigned by' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Member')).not.toBeInTheDocument();
  });

  it('the chairman sees the special permissions of ch-1 without reasons or actions', async () => {
    renderPage('/admin/roles?tab=special', 'en', 'chapter_chairman');
    const rows = await tableRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(
      screen.queryByRole('button', { name: 'Grant special permission' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Revoke/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Reason' })).not.toBeInTheDocument();
  });

  it('the national coordinator sees the rows of every chapter', async () => {
    renderPage('/admin/roles', 'en', 'national_coordinator');
    const rows = await tableRows();
    expect(rows).toHaveLength(openRoles());
    expect(screen.queryByRole('button', { name: 'Assign role' })).not.toBeInTheDocument();
  });

  it.each(['en', 'bg'] as const)('read-only view has no axe violations (%s)', async (lang) => {
    const { container } = renderPage('/admin/roles', lang, 'chapter_chairman');
    await tableRows();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});

describe('RolesPage languages and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderPage('/admin/roles', 'bg');
    await tableRows();
    expect(screen.getByRole('button', { name: 'Задай роля' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Търсене по име на член' })).toBeInTheDocument();
  });

  it('shows the error state with a retry', async () => {
    const { repositories } = await import('@/data/registry');
    vi.spyOn(repositories.roles, 'listAssignments').mockRejectedValueOnce(new Error('boom'));
    const { user } = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await tableRows()).toHaveLength(openRoles());
  });

  it.each(['en', 'bg'] as const)('has no axe violations on the page (%s)', async (lang) => {
    const { container } = renderPage('/admin/roles', lang);
    await tableRows();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it.each(['en', 'bg'] as const)(
    'has no axe violations with the assign dialog open (%s)',
    async (lang) => {
      renderPage('/admin/roles?dialog=assign', lang);
      const dialog = await screen.findByRole('dialog');
      expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
    },
  );

  it.each(['en', 'bg'] as const)(
    'has no axe violations with the special dialog open (%s)',
    async (lang) => {
      renderPage('/admin/roles?tab=special&dialog=special', lang);
      const dialog = await screen.findByRole('dialog');
      expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
    },
  );
});
