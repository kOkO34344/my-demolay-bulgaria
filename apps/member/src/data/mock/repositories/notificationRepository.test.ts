import { describe, expect, it } from 'vitest';

import { ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { BroadcastInput, Notification, NotificationPreferences } from '@/domain';

import { auditEntries, notificationsOf, signInAs } from '../testing';

import { createMockNotificationRepository } from './notificationRepository';

const notifications = createMockNotificationRepository();

const broadcast = (audience: BroadcastInput['audience']): BroadcastInput => ({
  audience,
  category: 'chapter',
  title: { en: 'Hall closed on Friday', bg: 'Залата е затворена в петък' },
  body: { en: 'We meet online instead.', bg: 'Ще се срещнем онлайн.' },
  link: null,
});

describe('notification repository', () => {
  it('lists only the signed-in user’s notifications, newest first, with filters', async () => {
    signInAs('active_member');
    const list = await notifications.list();
    expect(list.length).toBeGreaterThanOrEqual(12);
    expect(list.every((n) => n.userId === 'u-member')).toBe(true);
    expect([...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))).toEqual(list);
    const unread = await notifications.list({ filter: 'unread' });
    expect(unread.every((n) => n.readAt === null)).toBe(true);
    expect(await notifications.unreadCount()).toBe(unread.length);
    const events = await notifications.list({ category: 'events', limit: 2 });
    expect(events.length).toBeLessThanOrEqual(2);
    expect(events.every((n) => n.category === 'events')).toBe(true);
  });

  it('marks one or all as read; other people’s notifications are invisible', async () => {
    signInAs('active_member');
    const [first] = await notifications.list({ filter: 'unread' });
    await notifications.markRead(first?.id ?? '');
    expect(db.get('notifications', first?.id ?? '')?.readAt).not.toBeNull();
    const foreign = notificationsOf('u-admin')[0];
    await expect(notifications.markRead(foreign?.id ?? '')).rejects.toBeInstanceOf(NotFoundError);
    await notifications.markAllRead();
    expect(await notifications.unreadCount()).toBe(0);
    expect(notificationsOf('u-admin').some((n) => n.readAt === null)).toBe(true);
  });

  it('validates and stores notification preferences (email is simulated)', async () => {
    signInAs('active_member');
    const prefs = await notifications.getPreferences();
    const next: NotificationPreferences = {
      ...prefs,
      digest: 'daily',
      categories: { ...prefs.categories, events: { inApp: false, email: true } },
    };
    expect(await notifications.updatePreferences(next)).toEqual(next);
    expect(await notifications.getPreferences()).toEqual(next);
    await expect(
      notifications.updatePreferences({ ...next, digest: 'hourly' as 'daily' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('officers broadcast to their chapter; in-app preference is respected', async () => {
    db.update('members', 'u-s06', (m) => ({
      ...m,
      notificationPreferences: {
        ...m.notificationPreferences,
        categories: {
          ...m.notificationPreferences.categories,
          chapter: { inApp: false, email: true },
        },
      },
    }));
    signInAs('chapter_chairman');
    const activeInChapter = db
      .find('members', (m) => m.chapterId === 'ch-1')
      .filter((m) => db.get('users', m.userId)?.status === 'active' && m.userId !== 'u-advisor');
    const before = notificationsOf('u-s06').length;
    const result = await notifications.broadcast(
      broadcast({ scope: 'chapter', chapterId: 'ch-1' }),
    );
    expect(result.recipientCount).toBe(activeInChapter.length);
    expect(result.simulatedEmailCount).toBeGreaterThan(0);
    expect(notificationsOf('u-member')[0]?.title).toEqual({
      kind: 'text',
      text: { en: 'Hall closed on Friday', bg: 'Залата е затворена в петък' },
    });
    expect(notificationsOf('u-s06')).toHaveLength(before);
    expect(
      notificationsOf(db.find('members', (m) => m.chapterId === 'ch-2')[0]?.userId ?? '')[0]?.title,
    ).not.toEqual(notificationsOf('u-member')[0]?.title);
    expect(auditEntries('notification.broadcast')[0]).toMatchObject({
      actorId: 'u-advisor',
      chapterId: 'ch-1',
    });
  });

  it('N1: only the four categories SQL allows can be broadcast', async () => {
    signInAs('chapter_chairman');
    const target = { scope: 'chapter', chapterId: 'ch-1' } as const;
    for (const category of ['approvals', 'account', 'system'] as const) {
      await expect(
        notifications.broadcast({ ...broadcast(target), category }),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    for (const category of ['announcements', 'events', 'resources', 'chapter'] as const) {
      await expect(
        notifications.broadcast({ ...broadcast(target), category }),
      ).resolves.toBeDefined();
    }
  });

  it('national broadcasts need notification.send.national', async () => {
    signInAs('chapter_secretary');
    await expect(notifications.broadcast(broadcast({ scope: 'national' }))).rejects.toMatchObject({
      permission: 'notification.send.national',
    });
    await expect(
      notifications.broadcast(broadcast({ scope: 'chapter', chapterId: 'ch-2' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('national_coordinator');
    const result = await notifications.broadcast(broadcast({ scope: 'national' }));
    expect(result.recipientCount).toBe(
      db.count('users', (u) => u.status === 'active') - 1, // everyone except the sender
    );
  });
  describe('message-type notifications are hidden (bug 9)', () => {
    const isMessage = (n: Notification) => n.link?.entityType === 'message';

    it('are omitted from the list and the unread count, with the verified seeded numbers', async () => {
      signInAs('active_member');
      expect(notificationsOf('u-member').some(isMessage)).toBe(true);
      const list = await notifications.list();
      expect(list.some(isMessage)).toBe(false);
      expect(list).toHaveLength(13);
      expect(await notifications.unreadCount()).toBe(5);
    });

    it('still fill a page when the newest rows are all messages (filter runs before limit)', async () => {
      signInAs('active_member');
      for (let i = 0; i < 4; i++) {
        db.upsert('notifications', {
          id: `n-msg-${i}`,
          userId: 'u-member',
          category: 'chapter',
          title: { kind: 'text', text: { en: 'Message', bg: 'Съобщение' } },
          body: { kind: 'text', text: { en: 'Hi', bg: 'Здравей' } },
          link: { to: '/chapter', entityType: 'message', entityId: `m-${i}` },
          actorId: null,
          createdAt: `2099-01-0${i + 1}T00:00:00.000Z`,
          readAt: null,
        });
      }
      const page = await notifications.list({ limit: 3 });
      expect(page).toHaveLength(3);
      expect(page.some(isMessage)).toBe(false);
    });

    it('markAllRead leaves hidden rows unchanged; marking one hidden row is not found', async () => {
      signInAs('active_member');
      const hidden = notificationsOf('u-member').filter((n) => isMessage(n) && !n.readAt);
      expect(hidden.length).toBeGreaterThan(0);
      await notifications.markAllRead();
      expect(await notifications.unreadCount()).toBe(0);
      for (const n of hidden) expect(db.get('notifications', n.id)?.readAt).toBeNull();
      await expect(notifications.markRead(hidden[0]?.id ?? '')).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  it('refuses to switch off the in-app channel of the account category', async () => {
    signInAs('active_member');
    const prefs = await notifications.getPreferences();
    await expect(
      notifications.updatePreferences({
        ...prefs,
        categories: { ...prefs.categories, account: { inApp: false, email: true } },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await notifications.getPreferences()).toEqual(prefs);
  });

  it('serves preferences to a parent account', async () => {
    signInAs('parent');
    const prefs = await notifications.getPreferences();
    expect(prefs.categories.account.inApp).toBe(true);
    expect(await notifications.list()).toEqual([]);
  });
});
