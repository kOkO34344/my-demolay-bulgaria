import { describe, expect, it } from 'vitest';

import { queryKeys } from '@/data/hooks/queryKeys';
import { createMockMemberRepository } from '@/data/mock/repositories/memberRepository';
import { auditEntries, signInAs } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId } from '@/domain';
import {
  act,
  axeViolations,
  createTestQueryClient,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import MemberManagementPage from './MemberManagementPage';

type Options = { lang?: 'en' | 'bg'; queryClient?: ReturnType<typeof createTestQueryClient> };

function renderRoster(persona: DemoPersonaId, route = '/members', options: Options = {}) {
  return renderWithProviders(<MemberManagementPage />, {
    route,
    path: '/members',
    persona,
    ...options,
  });
}

const nameOf = (id: string) => db.require('members', id, 'member').displayName.en;

async function rosterRows(): Promise<HTMLElement[]> {
  const table = await screen.findByRole('table', { name: 'Members' });
  return within(table).getAllByRole('row').slice(1);
}

describe('MemberManagementPage: roster', () => {
  it('shows the chapter staff only the 19 people of ch-1', async () => {
    renderRoster('chapter_secretary');
    expect(await screen.findByText('19 members')).toBeInTheDocument();
    const rows = await rosterRows();
    expect(rows).toHaveLength(19);
    const expected = db.find('members', (m) => m.chapterId === 'ch-1').map((m) => m.displayName.en);
    expect(expected).toHaveLength(19);
    for (const name of expected)
      expect(screen.getByRole('button', { name: new RegExp(name) })).toBeVisible();
    expect(screen.queryByText('Tsvetan Bonev')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Chapter' })).not.toBeInTheDocument();
  });

  it('shows the administrator all 40 people on two pages, with a chapter filter', async () => {
    const { user } = renderRoster('sysadmin');
    expect(await screen.findByText('40 members')).toBeInTheDocument();
    expect(await rosterRows()).toHaveLength(25);
    expect(screen.getByRole('combobox', { name: 'Chapter' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go to next page' }));
    await waitFor(async () => expect(await rosterRows()).toHaveLength(15));
  });

  it('filters by chapter from the URL and finds the suspended Tsvetan Bonev', async () => {
    renderRoster('sysadmin', '/members?chapter=ch-2');
    expect(await screen.findByRole('button', { name: /Tsvetan Bonev/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Martin Georgiev/ })).not.toBeInTheDocument();
  });

  it.each(['chapter_treasurer', 'national_coordinator', 'active_member', 'parent'] as const)(
    'refuses %s (the repository, behind the route guard)',
    async (persona) => {
      renderRoster(persona);
      expect(await screen.findByText("You don't have access to this page")).toBeInTheDocument();
      expect(screen.queryByRole('table', { name: 'Members' })).not.toBeInTheDocument();
    },
  );

  it('keeps the open member when a search is committed in the same moment', async () => {
    const { user } = renderRoster('sysadmin');
    const search = await screen.findByRole('searchbox', {
      name: 'Search members by name or position',
    });
    await user.type(search, 'Simeon');
    // The debounced search and a click on a row can both land before the URL change has rendered.
    const row = await screen.findByRole('button', { name: /Simeon Atanasov/ });
    act(() => {
      row.click();
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(await screen.findByRole('dialog', { name: 'Simeon Atanasov' })).toBeVisible();
    expect(search).toHaveValue('Simeon');
  });

  it('never searches usernames or emails (bug 2)', async () => {
    const { user } = renderRoster('sysadmin');
    const search = await screen.findByRole('searchbox', {
      name: 'Search members by name or position',
    });
    await user.type(search, 'example.org');
    expect(await screen.findByText('No members match')).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, db.require('users', 'u-s01', 'user').username);
    expect(await screen.findByText('No members match')).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'Simeon');
    expect(await screen.findByRole('button', { name: /Simeon Atanasov/ })).toBeVisible();
    expect(document.body.textContent).not.toContain('@example.org');
  });

  it('has no messaging controls and no Message button', async () => {
    renderRoster('chapter_chairman', '/members?member=u-s01');
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /message/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /message/i })).not.toBeInTheDocument();
  });
});

describe('MemberManagementPage: drawer', () => {
  it('opens a pending member for the administrator with the verification link and no status button', async () => {
    renderRoster('sysadmin', '/members?member=u-s11');
    const drawer = await screen.findByRole('dialog', { name: 'Lyubomir Nedelchev' });
    expect(await within(drawer).findByRole('link', { name: 'Open verification' })).toHaveAttribute(
      'href',
      '/verification',
    );
    // Verification is the only way out of pending (alignment A2).
    expect(
      within(drawer).queryByRole('button', { name: 'Activate Lyubomir Nedelchev' }),
    ).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('group', { name: 'Account status' })).not.toBeInTheDocument();
  });

  it.each(['chapter_secretary', 'chapter_chairman'] as const)(
    'shows %s the waiting notice and no action for a pending member',
    async (persona) => {
      renderRoster(persona, '/members?member=u-s11');
      const drawer = await screen.findByRole('dialog', { name: 'Lyubomir Nedelchev' });
      expect(await within(drawer).findByText('Waiting for national verification')).toBeVisible();
      expect(
        within(drawer).queryByRole('group', { name: 'Account status' }),
      ).not.toBeInTheDocument();
      expect(
        within(drawer).queryByRole('link', { name: 'Open verification' }),
      ).not.toBeInTheDocument();
    },
  );

  it('shows not-found for a member outside the chapter (and leaks nothing)', async () => {
    renderRoster('chapter_secretary', '/members?member=u-p06');
    expect(await screen.findByText('Member not found')).toBeInTheDocument();
    expect(screen.queryByText('Tsvetan Bonev')).not.toBeInTheDocument();
  });

  it('shows contact details to staff who may see them, never the username', async () => {
    renderRoster('chapter_secretary', '/members?member=u-s10');
    const drawer = await screen.findByRole('dialog', { name: 'Simeon Atanasov' });
    expect(await within(drawer).findByText('Email')).toBeInTheDocument();
    expect(drawer.textContent).toContain('@example.org');
    expect(within(drawer).queryByText('Username')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('Contact details are hidden')).not.toBeInTheDocument();
  });

  it('hides the private block when the repository returns none', async () => {
    signInAs('chapter_chairman');
    const detail = await createMockMemberRepository().get('u-s01');
    const queryClient = createTestQueryClient();
    queryClient.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
    queryClient.setQueryData(queryKeys.members.detail('u-s01'), { ...detail, private: null });
    renderRoster('chapter_chairman', '/members?member=u-s01', { queryClient });
    const drawer = await screen.findByRole('dialog', { name: nameOf('u-s01') });
    expect(await within(drawer).findByText('Contact details are hidden')).toBeVisible();
    expect(drawer.textContent).not.toContain('@example.org');
  });

  it('shows a parent’s linked child by name only', async () => {
    renderRoster('sysadmin', '/members?member=u-par1');
    const drawer = await screen.findByRole('dialog', { name: 'Daniela Koleva' });
    expect(await within(drawer).findByText('Nikola Marinov')).toBeVisible();
    expect(drawer.textContent).not.toMatch(/DEM-BG/);
  });
});

describe('MemberManagementPage: status actions', () => {
  it('offers the chairman both Reactivate and Expel for a suspended member', async () => {
    renderRoster('chapter_chairman', '/members?member=u-s10');
    const drawer = await screen.findByRole('dialog', { name: 'Simeon Atanasov' });
    expect(
      await within(drawer).findByRole('button', { name: 'Reactivate Simeon Atanasov' }),
    ).toBeVisible();
    expect(within(drawer).getByRole('button', { name: 'Expel Simeon Atanasov' })).toBeVisible();
    expect(within(drawer).queryByRole('button', { name: /^Suspend/ })).not.toBeInTheDocument();
  });

  it('shows chapter staff no action for an expelled member', async () => {
    db.update('users', 'u-s10', { status: 'expelled' }, 'user');
    renderRoster('chapter_chairman', '/members?member=u-s10');
    const drawer = await screen.findByRole('dialog', { name: 'Simeon Atanasov' });
    expect((await within(drawer).findAllByText('Expelled')).length).toBeGreaterThan(0);
    expect(within(drawer).queryByRole('group', { name: 'Account status' })).not.toBeInTheDocument();
  });

  it('lets the chairman suspend a member with a reason (toast, badge, audit entry)', async () => {
    const { user } = renderRoster('chapter_chairman', '/members?member=u-s07');
    const name = nameOf('u-s07');
    const drawer = await screen.findByRole('dialog', { name });
    await user.click(await within(drawer).findByRole('button', { name: `Suspend ${name}` }));
    const dialog = await screen.findByRole('alertdialog', { name: `Suspend ${name}?` });
    expect(within(dialog).getByText(/not sent to the member/)).toBeVisible();
    expect(within(dialog).getByText(/Do not include health, family/)).toBeVisible();
    await user.type(within(dialog).getByLabelText('Reason'), 'no');
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    expect(
      await within(dialog).findByText('Give a reason of 5 to 300 characters.'),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reason'), ' dues unpaid for two terms');
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    expect(await screen.findByText(`${name} was suspended.`)).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(drawer).getAllByText('Suspended', { selector: '[data-status]' }).length,
      ).toBeGreaterThan(0),
    );
    expect(auditEntries('member.status_changed', 'u-s07')[0]).toMatchObject({
      actorId: 'u-advisor',
    });
    expect(await within(drawer).findByText(/dues unpaid for two terms/)).toBeVisible();
  });

  it('gives the secretary no button for the treasurer, the chairman or themself', async () => {
    for (const id of ['u-treasurer', 'u-advisor', 'u-officer']) {
      const { unmount } = renderRoster('chapter_secretary', `/members?member=${id}`);
      const drawer = await screen.findByRole('dialog', { name: nameOf(id) });
      await within(drawer).findByText('Roles');
      expect(
        within(drawer).queryByRole('group', { name: 'Account status' }),
      ).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe('MemberManagementPage: language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderRoster('sysadmin', '/members?member=u-s10', { lang: 'bg' });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Управление на членовете',
        hidden: true,
      }),
    ).toBeInTheDocument();
    const drawer = await screen.findByRole('dialog', { name: 'Симеон Атанасов' });
    expect(await within(drawer).findByRole('button', { name: /^Възстановяване:/ })).toBeVisible();
    expect(within(drawer).getByText('История на статуса')).toBeVisible();
  });

  it('has no axe violations for the roster', async () => {
    const { container } = renderRoster('sysadmin');
    await screen.findByText('40 members');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('has no axe violations for the open drawer, in English and Bulgarian', async () => {
    for (const lang of ['en', 'bg'] as const) {
      const { unmount } = renderRoster('sysadmin', '/members?member=u-s10', { lang });
      const drawer = await screen.findByRole('dialog');
      await within(drawer).findByRole('button', { name: /^(Reactivate|Възстановяване)/ });
      expect(summarizeViolations(await axeViolations(drawer))).toEqual([]);
      unmount();
    }
  });
});
