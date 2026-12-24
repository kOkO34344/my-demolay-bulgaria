import { describe, expect, it, vi } from 'vitest';

import { chapterScope } from '@/auth';
import { repositories } from '@/data/registry';
import { signInAsUser, type signInAsCustom } from '@/data/mock/testing';
import { db } from '@/data/store';
import type { DemoPersonaId, Permission } from '@/domain';
import {
  axeViolations,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import OfficerWorkspacePage from './OfficerWorkspacePage';

const PARENTS_EVENING = 'ev-ch1-past-parents-evening';

function renderPage(
  persona: DemoPersonaId,
  options: {
    lang?: 'en' | 'bg';
    theme?: 'light' | 'dark';
    grants?: Parameters<typeof signInAsCustom>[0];
  } = {},
) {
  const { lang = 'en', theme = 'light', grants } = options;
  return renderWithProviders(<OfficerWorkspacePage />, {
    route: '/workspace',
    ...(grants ? { grants } : { persona }),
    lang,
    theme,
  });
}

async function pageReady() {
  await screen.findByRole('heading', { level: 1 });
  await waitFor(() => expect(screen.queryByText(/^Loading/)).not.toBeInTheDocument());
}

/** Waits until every card has left its loading state. */
async function settled() {
  await pageReady();
  await waitFor(() => expect(screen.getByRole('status')).not.toBeEmptyDOMElement());
}

function card(name: string) {
  return screen.getByRole('region', { name });
}

function cardNames(): string[] {
  return screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent ?? '');
}

function itemNames(name: string): string[] {
  return within(card(name))
    .queryAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function badge(name: string): string | null {
  const text = within(card(name)).queryByText(/^\d+ waiting$/)?.textContent;
  return text ?? null;
}

function quickActions(): string[] {
  const nav = screen.queryByRole('navigation', { name: 'Quick actions' });
  return nav
    ? within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent ?? '')
    : [];
}

function grantOnly(...permissions: Permission[]) {
  return {
    specialAssignments: permissions.map((permission) => ({
      id: `sa-${permission}`,
      userId: 'u-member',
      permission,
      scope: chapterScope('ch-1'),
      startsAt: new Date(Date.now() - 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000 * 30).toISOString(),
      reason: 'test',
      approverId: 'u-officer',
      createdBy: 'u-officer',
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      revokedAt: null,
      revokedBy: null,
      revokeReason: null,
    })),
  };
}

describe('OfficerWorkspacePage: who sees what', () => {
  it('shows the Secretary their posts, attendance, documents, invitations and chapter', async () => {
    renderPage('chapter_secretary');
    await settled();

    expect(cardNames()).toEqual([
      'Attendance to record',
      'Documents needing review',
      'Invitations pending',
      'My posts',
      'At a glance',
    ]);
    expect(quickActions()).toEqual(['New post', 'Add a document', 'Invite someone', 'Open roster']);
    expect(badge('My posts')).toBe('3 waiting');
    expect(badge('Attendance to record')).toBe('1 waiting');
    expect(badge('Documents needing review')).toBe('1 waiting');
    expect(badge('Invitations pending')).toBe('1 waiting');
    expect(
      within(card('My posts')).getByRole('link', {
        name: /Bowling night for members.*Returned for changes/,
      }),
    ).toBeInTheDocument();
    expect(itemNames('My posts')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('6 things need your attention');
    expect(screen.queryByText('You are all caught up')).not.toBeInTheDocument();
  });

  it('shows the Chairman the review queue and the drafts to publish', async () => {
    renderPage('chapter_chairman');
    await settled();

    expect(cardNames()).toEqual([
      'Awaiting my review',
      'Attendance to record',
      'Draft events to publish',
      'Documents needing review',
      'Invitations pending',
      'My posts',
      'At a glance',
    ]);
    expect(quickActions()).toEqual([
      'New post',
      'New event',
      'Add a document',
      'Invite someone',
      'Open roster',
    ]);
    expect(badge('Awaiting my review')).toBe('3 waiting');
    expect(badge('Draft events to publish')).toBe('1 waiting');
    expect(badge('Attendance to record')).toBe('1 waiting');
    expect(badge('Documents needing review')).toBe('1 waiting');
    expect(badge('Invitations pending')).toBe('1 waiting');
  });

  it.each<DemoPersonaId>(['national_coordinator', 'sysadmin'])(
    'shows %s every queue with the national counts',
    async (persona) => {
      renderPage(persona);
      await settled();

      expect(badge('Awaiting my review')).toBe('4 waiting');
      expect(badge('Draft events to publish')).toBe('1 waiting');
      expect(badge('New accounts to verify')).toBe('2 waiting');
      // The coordinator's document rights are national, so the chapter minutes do not count for
      // them (the spec text says 2; the policy and the Resources screen say 1).
      expect(badge('Documents needing review')).toBe(
        persona === 'sysadmin' ? '2 waiting' : '1 waiting',
      );
      expect(badge('Invitations pending')).toBe('1 waiting');
      expect(badge('Attendance to record')).toBe('1 waiting');
      expect(within(card('Helpdesk')).getByText('2 open tickets')).toBeInTheDocument();
      expect(within(card('Helpdesk')).getByText('1 answered ticket')).toBeInTheDocument();
      expect(quickActions()).toContain('Helpdesk queue');
      if (persona === 'national_coordinator') expect(quickActions()).not.toContain('Open roster');
      else expect(quickActions()).toContain('Open roster');
    },
  );

  it.each<DemoPersonaId>(['chapter_treasurer', 'active_member', 'parent'])(
    'shows %s the permission-denied page',
    async (persona) => {
      renderPage(persona);
      expect(
        await screen.findByRole('heading', { level: 1, name: /don.t have access/i }),
      ).toBeInTheDocument();
      expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
    },
  );
});

describe('OfficerWorkspacePage: a single permission', () => {
  it('shows only the attendance card and the chapter summary for attendance.manage', async () => {
    renderPage('active_member', { grants: grantOnly('attendance.manage') });
    await settled();
    expect(cardNames()).toEqual(['Attendance to record', 'At a glance']);
    expect(quickActions()).toEqual([]);
  });

  it.each<[Permission, string[]]>([
    ['translation.create', ['My posts', 'At a glance']],
    ['resource.upload', ['Documents needing review', 'At a glance']],
    ['event.create', ['At a glance']],
  ])('shows a coherent page for only %s', async (permission, expected) => {
    renderPage('active_member', { grants: grantOnly(permission) });
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(cardNames()).toEqual(expected));
  });
});

describe('OfficerWorkspacePage: failures and the caught-up state', () => {
  it('lets one failing card show its error while the others load', async () => {
    vi.spyOn(repositories.invitations, 'list').mockRejectedValue(new Error('boom'));
    renderPage('chapter_secretary');
    await pageReady();
    const invitations = await screen.findByRole('region', { name: 'Invitations pending' });
    await within(invitations).findByRole('button', { name: /try again|retry/i });
    await waitFor(() => expect(badge('My posts')).toBe('3 waiting'));
    expect(badge('Attendance to record')).toBe('1 waiting');
  });

  it('says everyone is caught up once the attendance has been recorded', async () => {
    signInAsUser('u-officer');
    const sheet = await repositories.events.listAttendance(PARENTS_EVENING);
    await repositories.events.recordAttendance(
      PARENTS_EVENING,
      sheet.map((entry) => ({ userId: entry.person.id, status: 'absent' as const })),
    );
    renderPage('active_member', { grants: grantOnly('attendance.manage', 'attendance.read') });
    await settled();
    expect(screen.getByText('You are all caught up')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('0 things need your attention');
    expect(within(card('Attendance to record')).getByText('Nothing waiting')).toBeInTheDocument();
  });
});

describe('OfficerWorkspacePage: updates without a reload', () => {
  it('drops the attendance card after attendance is recorded', async () => {
    const { queryClient } = renderPage('chapter_secretary');
    await settled();
    expect(badge('Attendance to record')).toBe('1 waiting');

    const sheet = await repositories.events.listAttendance(PARENTS_EVENING);
    await repositories.events.recordAttendance(
      PARENTS_EVENING,
      sheet.map((entry) => ({ userId: entry.person.id, status: 'absent' as const })),
    );
    await queryClient.invalidateQueries();
    await waitFor(() => expect(badge('Attendance to record')).toBeNull());
    expect(within(card('Attendance to record')).getByText('Nothing waiting')).toBeInTheDocument();
  });

  it('drops the draft events card after the draft is published', async () => {
    const { queryClient } = renderPage('chapter_chairman');
    await settled();
    expect(badge('Draft events to publish')).toBe('1 waiting');

    const draft = db.get('events', 'ev-ch1-draft-bazaar');
    if (!draft) throw new Error('seed missing');
    db.upsert('events', {
      ...draft,
      translations: {
        ...draft.translations,
        bg: { title: 'Коледен базар', summary: 'Базар.', description: 'Търсим доброволци.' },
      },
      location: {
        ...draft.location,
        name: { en: 'Community hall', bg: 'Читалище' },
      },
    });
    await repositories.events.publish('ev-ch1-draft-bazaar');
    await queryClient.invalidateQueries();
    await waitFor(() => expect(badge('Draft events to publish')).toBeNull());
  });

  it('moves a returned post out of my posts when the author submits it', async () => {
    const { queryClient } = renderPage('chapter_secretary');
    await settled();
    expect(
      within(card('My posts')).getByRole('link', { name: /Bowling night.*Returned for changes/ }),
    ).toBeInTheDocument();

    await repositories.posts.submit('ann-ch1-returned-bowling');
    await queryClient.invalidateQueries();
    await waitFor(() =>
      expect(
        within(card('My posts')).getByRole('link', { name: /Bowling night.*Submitted, waiting/ }),
      ).toBeInTheDocument(),
    );
  });
});

describe('OfficerWorkspacePage: language and accessibility', () => {
  it('renders in Bulgarian', async () => {
    renderPage('chapter_chairman', { lang: 'bg' });
    await screen.findByRole('heading', { level: 1, name: 'Работен панел' });
    expect(await screen.findByRole('region', { name: 'Чакат моя преглед' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Бързи действия' })).toBeInTheDocument();
  });

  it.each<['en' | 'bg', 'light' | 'dark']>([
    ['en', 'light'],
    ['bg', 'dark'],
  ])('has no axe violations in %s (%s)', async (lang, theme) => {
    const { container } = renderPage('national_coordinator', { lang, theme });
    await waitFor(() => expect(screen.getByRole('status')).not.toBeEmptyDOMElement());
    const violations = await axeViolations(container);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});
