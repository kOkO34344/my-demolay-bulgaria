import { describe, expect, it } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';

import { isSafeAppPath, parseCategory, routeIdForPath } from './notificationsView';

describe('isSafeAppPath', () => {
  it('accepts in-app paths only', () => {
    expect(isSafeAppPath('/news/a-1')).toBe(true);
    expect(isSafeAppPath('/profile#security')).toBe(true);
    for (const bad of ['//evil', 'javascript:alert(1)', 'https://x.test', '', '/\\evil', 'news']) {
      expect(isSafeAppPath(bad)).toBe(false);
    }
    expect(isSafeAppPath(null)).toBe(false);
  });
});

describe('parseCategory', () => {
  it('rejects unknown values', () => {
    expect(parseCategory('events')).toBe('events');
    expect(parseCategory('nope')).toBe('all');
    expect(parseCategory(null)).toBe('all');
  });
});

describe('routeIdForPath', () => {
  it('prefers the most specific pattern', () => {
    expect(routeIdForPath('/admin/sync')).toBe('adminSync');
    expect(routeIdForPath('/events/x/edit')).toBe('eventEdit');
    expect(routeIdForPath('/content/x/edit')).toBe('contentEdit');
    expect(routeIdForPath('/events/x/attendance')).toBe('eventAttendance');
    expect(routeIdForPath('/helpdesk/queue')).toBe('helpdeskQueue');
    expect(routeIdForPath('/events/new')).toBe('eventCreate');
    expect(routeIdForPath('/events/ev-1')).toBe('eventDetail');
    expect(routeIdForPath('/members?member=u-s11')).toBe('members');
    expect(routeIdForPath('/profile#security')).toBe('profile');
    expect(routeIdForPath('/resources?q=Ritual')).toBe('resources');
  });

  it('gives null for unknown or unsafe paths', () => {
    expect(routeIdForPath('/nowhere')).toBeNull();
    expect(routeIdForPath('//evil')).toBeNull();
  });

  it('maps every seeded notification link to a registered route', () => {
    const userIds = new Set<string>(Object.values(DEMO_USER_IDS));
    const links = db
      .find('notifications', (n) => userIds.has(n.userId) && n.link !== null)
      .map((n) => n.link?.to ?? '');
    expect(links.length).toBeGreaterThan(10);
    for (const to of links) expect(routeIdForPath(to), to).not.toBeNull();
  });
});
