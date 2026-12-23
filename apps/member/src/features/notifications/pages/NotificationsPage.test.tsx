import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { canAccessRoute } from '@/auth';
import { repositories } from '@/data/registry';
import { db } from '@/data/store';
import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import type { DemoPersonaId } from '@/domain';
import {
  axeViolations,
  personaSubject,
  renderWithProviders,
  screen,
  summarizeViolations,
  waitFor,
  within,
} from '@/test';

import { routeIdForPath } from '../notificationsView';

import NotificationsPage from './NotificationsPage';

afterEach(() => {
  toast.dismiss();
  vi.restoreAllMocks();
});

function renderPage(persona: DemoPersonaId, route = '/notifications', lang: 'en' | 'bg' = 'en') {
  return renderWithProviders(<NotificationsPage />, {
    route,
    path: '/notifications',
    persona,
    lang,
    routes: [{ path: '/events/:eventId', element: <p>event detail page</p> }],
  });
}

async function rows() {
  const list = await screen.findByRole('list', { name: /^(Your notifications|Твоите известия)$/ });
  return within(list).getAllByRole('listitem');
}

describe('NotificationsPage', () => {
  it('lists the visible notifications of a member, newest first, with the unread ones marked', async () => {
    renderPage('active_member');
    const items = await rows();
    expect(items).toHaveLength(13);
    expect(items.filter((li) => within(li).queryByText('Unread'))).toHaveLength(5);
    expect(screen.queryByText(/Viktor Stoyanov/)).not.toBeInTheDocument();
    const dates = items.map((li) => li.querySelector('time')?.getAttribute('datetime') ?? '');
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('filters by unread and by category from the URL', async () => {
    renderPage('active_member', '/notifications?unread=1');
    expect(await rows()).toHaveLength(5);
  });

  it('filters by category', async () => {
    renderPage('active_member', '/notifications?category=events');
    const items = await rows();
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThan(13);
  });

  it('combined filters without matches offer "Clear filters"', async () => {
    const { user } = renderPage('active_member', '/notifications?unread=1&category=system');
    expect(await screen.findByText('No notifications match')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await rows()).toHaveLength(13);
  });

  it('opening a row marks it read, lowers the count and links to the event', async () => {
    const { user } = renderPage('active_member');
    const markRead = vi.spyOn(repositories.notifications, 'markRead');
    const link = await screen.findByRole('link', { name: /Reply soon: Installation of officers/ });
    expect(link).toHaveAttribute('href', '/events/ev-ch1-installation');
    await user.click(link);
    expect(markRead).toHaveBeenCalledWith('ntf-member-04');
    expect(await screen.findByText('event detail page')).toBeInTheDocument();
    expect(await repositories.notifications.unreadCount()).toBe(4);
  });

  it('"Mark all as read" empties the unread count and is then disabled', async () => {
    const { user } = renderPage('active_member');
    await rows();
    const button = screen.getByRole('button', { name: 'Mark all as read' });
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(await screen.findByText('All notifications are marked as read.')).toBeInTheDocument();
    expect(await repositories.notifications.unreadCount()).toBe(0);
  });

  it.each<DemoPersonaId>(['parent', 'chapter_treasurer'])(
    '%s gets the empty state and a working preferences tab',
    async (persona) => {
      const { user } = renderPage(persona);
      expect(await screen.findByText("You're all caught up")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
      await user.click(screen.getByRole('tab', { name: 'Preferences' }));
      expect(
        await screen.findByRole('heading', { name: 'Notification preferences' }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('switch', { name: /^By email: Events$/ }));
      await user.click(screen.getByRole('button', { name: 'Save preferences' }));
      expect(await screen.findByText('Notification preferences saved.')).toBeInTheDocument();
    },
  );

  it('shows text, not a link, when the persona may not open the target route', async () => {
    db.upsert('notifications', {
      id: 'n-test-members',
      userId: DEMO_USER_IDS.national_coordinator,
      category: 'approvals',
      title: { kind: 'text', text: { en: 'Pending member check', bg: 'Проверка на член' } },
      body: { kind: 'text', text: { en: 'Open the roster.', bg: 'Отворете списъка.' } },
      link: { to: '/members?member=u-s11', entityType: 'member', entityId: 'u-s11' },
      actorId: null,
      createdAt: '2099-01-01T00:00:00.000Z',
      readAt: null,
    });
    db.upsert('notifications', {
      id: 'n-test-evil',
      userId: DEMO_USER_IDS.national_coordinator,
      category: 'system',
      title: { kind: 'text', text: { en: 'Unsafe target', bg: 'Опасна цел' } },
      body: { kind: 'text', text: { en: 'No link here.', bg: 'Без връзка.' } },
      link: { to: '//evil.test', entityType: 'user', entityId: 'x' },
      actorId: null,
      createdAt: '2099-01-02T00:00:00.000Z',
      readAt: null,
    });
    renderPage('national_coordinator');
    expect(await screen.findByText('Pending member check')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Pending member check/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Unsafe target/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark as read: Unsafe target' })).toBeInTheDocument();
  });

  it.each<DemoPersonaId>([
    'active_member',
    'chapter_secretary',
    'chapter_chairman',
    'national_coordinator',
    'sysadmin',
  ])('%s: a row is a link exactly when the route access rule passes', async (persona) => {
    const subject = personaSubject(persona);
    const seeded = db
      .find('notifications', (n) => n.userId === subject.userId && n.link?.entityType !== 'message')
      .filter((n) => n.link !== null);
    const expected = seeded.filter((n) => {
      const id = routeIdForPath(n.link?.to ?? '');
      expect(id, n.link?.to).not.toBeNull();
      return id !== null && canAccessRoute(subject, id);
    });
    renderPage(persona);
    const items = await rows();
    expect(items.filter((li) => li.querySelector('a'))).toHaveLength(expected.length);
    expect(items.filter((li) => !li.querySelector('a') && !li.querySelector('time'))).toHaveLength(
      0,
    );
  });

  it('links an officer to the returned post', async () => {
    renderPage('chapter_secretary');
    const link = await screen.findByRole('link', { name: /Bowling night for members/ });
    expect(link).toHaveAttribute('href', '/content/ann-ch1-returned-bowling/edit');
  });

  it('has no axe violations in English and Bulgarian', async () => {
    const en = renderPage('active_member');
    await rows();
    expect(summarizeViolations(await axeViolations(en.container))).toEqual([]);
    en.unmount();
    const bg = renderPage('active_member', '/notifications?category=events', 'bg');
    expect(await screen.findByRole('heading', { level: 1, name: 'Известия' })).toBeInTheDocument();
    await rows();
    expect(screen.getByRole('combobox', { name: 'Категория' })).toHaveTextContent('Събития');
    expect(summarizeViolations(await axeViolations(bg.container))).toEqual([]);
  });
});
