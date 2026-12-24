import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { EventInput, EventView } from '@/domain';
import { DB_LIMITS } from '@/domain/limits';
import { clock } from '@/lib/clock';

import { auditEntries, notificationsOf, signInAs, signInAsCustom, signInAsUser } from '../testing';

import { createMockEventRepository } from './eventRepository';

const events = createMockEventRepository();

const SPRING = 'ev-ch1-placeholder-spring';
const SERVICE = 'ev-ch1-placeholder-service';
const CH2 = 'ev-ch2-placeholder-meeting';
const NATIONAL = 'ev-nat-placeholder-camp';
const OPEN_ADDED = 'ev-ch1-open-added';

function inDays(days: number, hours = 15): string {
  const d = new Date(clock.now().getTime() + days * 86_400_000);
  d.setUTCHours(hours, 0, 0, 0);
  return d.toISOString();
}

const addInput = (overrides: Partial<EventInput> = {}): EventInput => ({
  translations: { bg: { title: 'Разходка в парка', summary: '', description: 'Кратка разходка.' } },
  scope: 'chapter',
  chapterId: 'ch-1',
  category: 'social',
  startsAt: inDays(7),
  endsAt: inDays(7, 17),
  location: {
    name: { en: '', bg: 'Парк (демо)' },
    address: { en: '', bg: '' },
    online: false,
    url: null,
  },
  capacity: null,
  registrationDeadline: null,
  participantVisibility: 'organizers',
  ...overrides,
});

const fillInput = (view: EventView, title = 'Spring gathering'): EventInput => ({
  translations: {
    ...view.translations,
    en: { title, summary: '', description: 'Food and games.' },
  },
  scope: view.scope,
  chapterId: view.chapterId,
  category: view.category,
  startsAt: view.startsAt,
  endsAt: view.endsAt,
  location: {
    name: { en: 'Hall', bg: 'Зала' },
    address: { en: '', bg: '' },
    online: false,
    url: null,
  },
  capacity: null,
  registrationDeadline: null,
  participantVisibility: 'organizers',
});

const key = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictError);
  return error as ConflictError;
};

describe('addEvent: who may add', () => {
  it('lets an active member, an advisor and an officer add to the own chapter, published at once', async () => {
    for (const persona of ['active_member', 'chapter_chairman', 'chapter_treasurer'] as const) {
      signInAs(persona);
      const view = await events.addEvent(addInput());
      expect(view).toMatchObject({
        status: 'published',
        scope: 'chapter',
        chapterId: 'ch-1',
        addedByMember: true,
        needsDetails: false,
        revision: 1,
        participantVisibility: 'organizers',
        capacity: null,
        imageUrl: null,
      });
      expect(await events.get(view.id)).toMatchObject({ id: view.id });
    }
  });

  it('refuses a parent, a senior without an office and an unknown chapter, and writes nothing', async () => {
    const before = db.list('events').length;
    signInAs('parent');
    await expect(events.addEvent(addInput())).rejects.toBeInstanceOf(ForbiddenError);
    signInAsCustom({ base: 'active_member', memberType: 'senior', roles: [] });
    await expect(events.addEvent(addInput())).rejects.toMatchObject({ permission: 'event.add' });
    signInAs('active_member');
    await expect(events.addEvent(addInput({ chapterId: 'ch-9' }))).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(db.list('events')).toHaveLength(before);
  });

  it('refuses a national event and another chapter', async () => {
    signInAs('active_member');
    await expect(
      events.addEvent(addInput({ scope: 'national', chapterId: null })),
    ).rejects.toMatchObject({ permission: 'event.add' });
    await expect(events.addEvent(addInput({ chapterId: 'ch-2' }))).rejects.toMatchObject({
      permission: 'event.add',
    });
  });

  it('needs a title in one language only, and ignores the rest of what a member may not set', async () => {
    signInAs('active_member');
    await expect(
      events.addEvent(
        addInput({ translations: { en: { title: '', summary: '', description: '' } } }),
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    const view = await events.addEvent(
      addInput({ capacity: 5, registrationDeadline: inDays(3), participantVisibility: 'members' }),
    );
    expect(view).toMatchObject({
      capacity: null,
      registrationDeadline: null,
      participantVisibility: 'organizers',
      translationStatus: { en: 'missing' },
    });
  });
});

describe('addEvent: window and limits', () => {
  it('holds the start to the window of the database limits', async () => {
    signInAs('active_member');
    const at = (days: number) => ({ startsAt: inDays(days), endsAt: inDays(days, 17) });
    await expect(events.addEvent(addInput(at(-3)))).rejects.toMatchObject({
      formErrorKey: 'eventsOpenDb.errors.dateWindow',
      fieldErrors: { startsAt: 'eventsOpenDb.errors.dateWindow' },
    });
    await expect(
      events.addEvent(addInput(at(DB_LIMITS.EVENT_ADD_MAX_DAYS_AHEAD + 5))),
    ).rejects.toMatchObject({ formErrorKey: 'eventsOpenDb.errors.dateWindow' });
    // one day back is still inside the window
    expect(
      (await events.addEvent(addInput({ startsAt: inDays(0, 1), endsAt: inDays(0, 3) }))).id,
    ).toBeTruthy();
  });

  it('says rate_limited on the 6th event in an hour, then the daily and the chapter limits', async () => {
    signInAs('active_member');
    for (let i = 0; i < DB_LIMITS.EVENT_ADD_PER_HOUR; i += 1) await events.addEvent(addInput());
    const error = await key(events.addEvent(addInput()));
    expect(error.reasonKey).toBe('accounts.errors.rateLimited');
  });

  it('a daily limit of 15 and a chapter limit of 100 upcoming member-added events', async () => {
    signInAs('active_member');
    const member = 'u-member';
    const stamp = new Date(clock.now().getTime() - 3 * 3600_000).toISOString();
    const template = {
      ...db.require('events', OPEN_ADDED, 'event'),
      createdAt: new Date(clock.now().getTime() - 3 * 86_400_000).toISOString(),
    };
    db.upsert('events', template);
    db.transaction(() => {
      for (let i = 0; i < DB_LIMITS.EVENT_ADD_PER_DAY - 1; i += 1) {
        db.upsert('events', {
          ...template,
          id: `ev-filler-${i}`,
          createdBy: member,
          createdAt: stamp,
        });
      }
    });
    // 14 earlier today and this one make 15; the 16th is refused
    await events.addEvent(addInput());
    expect((await key(events.addEvent(addInput()))).reasonKey).toBe(
      'eventsOpenDb.errors.dailyLimit',
    );

    signInAs('chapter_treasurer');
    db.transaction(() => {
      for (let i = 0; i < DB_LIMITS.EVENT_OPEN_UPCOMING_PER_CHAPTER; i += 1) {
        db.upsert('events', {
          ...template,
          id: `ev-full-${i}`,
          createdBy: 'u-other',
          createdAt: new Date(clock.now().getTime() - 3 * 86_400_000).toISOString(),
        });
      }
    });
    expect((await key(events.addEvent(addInput()))).reasonKey).toBe(
      'eventsOpenDb.errors.chapterFull',
    );
  });
});

describe('addEvent: audit and notification', () => {
  it('tells exactly the chapter Master Councillor, Chairmen and Secretary, never the creator', async () => {
    signInAs('active_member');
    const before = (id: string) => notificationsOf(id).length;
    const watch = [
      'u-s01',
      'u-officer',
      'u-advisor',
      'u-s12',
      'u-admin',
      'u-s08',
      'u-treasurer',
      'u-p01',
      'u-member',
    ];
    const counts = Object.fromEntries(watch.map((id) => [id, before(id)]));
    const view = await events.addEvent(addInput());
    const told = watch.filter((id) => before(id) === (counts[id] ?? 0) + 1);
    expect(told.sort()).toEqual(['u-advisor', 'u-officer', 'u-s01', 'u-s12']);
    const note = notificationsOf('u-s01')[0];
    expect(note?.title).toMatchObject({ key: 'messages.notifications.eventAdded.title' });
    expect(note?.actorId).toBeNull();
    expect(JSON.stringify(note)).not.toContain('Разходка');
    expect(note?.link).toEqual({
      to: `/events/${view.id}`,
      entityType: 'event',
      entityId: view.id,
    });
  });

  it('an officer who adds an event is not told about their own', async () => {
    signInAs('chapter_chairman');
    const before = notificationsOf('u-advisor').length;
    await events.addEvent(addInput());
    expect(notificationsOf('u-advisor')).toHaveLength(before);
  });

  it('writes one audit entry with ids only', async () => {
    signInAs('active_member');
    const view = await events.addEvent(addInput());
    const [entry, ...rest] = auditEntries('event.added', view.id);
    expect(rest).toHaveLength(0);
    expect(entry?.metadata).toEqual({ eventId: view.id, chapterId: 'ch-1' });
    expect(JSON.stringify(entry)).not.toContain('Разходка');
    expect(JSON.stringify(entry)).not.toContain('Martin');
  });
});

describe('the creator is hidden', () => {
  it('shows the person only to the creator and the managers, in the response itself', async () => {
    signInAs('active_member');
    const own = await events.get(OPEN_ADDED);
    expect(own.organizer?.displayName.en).toContain('Martin');
    expect(own.createdBy).toBe('u-member');

    for (const userId of ['u-p02', 'u-s08', 'u-treasurer']) {
      signInAsUser(userId);
      const other = userId === 'u-p02' ? null : await events.get(OPEN_ADDED);
      if (other) {
        expect(JSON.stringify(other)).not.toContain('Martin');
        expect(other).toMatchObject({ organizer: null, organizerId: null, createdBy: null });
      }
    }
    signInAs('chapter_chairman');
    const manager = await events.get(OPEN_ADDED);
    expect(manager.organizer?.displayName.en).toContain('Martin');
    signInAsUser('u-s01');
    expect((await events.get(OPEN_ADDED)).organizer).not.toBeNull();

    signInAs('active_member');
    const listed = (await events.list({ when: 'upcoming' })).find((e) => e.id === OPEN_ADDED);
    expect(listed?.organizer?.id).toBe('u-member');
    signInAsUser('u-s08');
    const hidden = (await events.list({ when: 'upcoming' })).find((e) => e.id === OPEN_ADDED);
    expect(hidden?.organizer).toBeNull();
    expect(JSON.stringify(hidden)).not.toContain('Martin');
  });
});

describe('creator rights', () => {
  it('lets the creator edit and cancel their own event, but not another member’s', async () => {
    signInAs('active_member');
    const view = await events.addEvent(addInput());
    const edited = await events.update(view.id, {
      ...addInput(),
      translations: { bg: { title: 'Нов час', summary: '', description: '' } },
    });
    expect(edited.translations.bg?.title).toBe('Нов час');
    expect(edited.revision).toBe(2);
    expect(edited).toMatchObject({ addedByMember: true, scope: 'chapter', chapterId: 'ch-1' });

    signInAs('chapter_treasurer');
    const theirs = await events.addEvent(addInput());
    signInAs('active_member');
    await expect(events.update(theirs.id, addInput())).rejects.toMatchObject({
      permission: 'event.update',
    });
    await expect(events.cancel(theirs.id, 'No')).rejects.toBeInstanceOf(ForbiddenError);
    // a staff-created event
    await expect(events.update('ev-ch1-meeting-next', addInput())).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(events.cancel('ev-ch1-meeting-next', 'No')).rejects.toBeInstanceOf(ForbiddenError);

    const cancelled = await events.cancel(view.id, 'Rain');
    expect(cancelled).toMatchObject({ status: 'cancelled', cancelledReason: 'Rain' });
    await expect(events.cancel(view.id, '')).rejects.toBeInstanceOf(Error);
  });

  it('does not let a creator move the event or change the participant list', async () => {
    signInAs('active_member');
    const view = await events.addEvent(addInput());
    const moved = await events.update(view.id, {
      ...addInput({ scope: 'national', chapterId: null, participantVisibility: 'members' }),
    });
    expect(moved).toMatchObject({
      scope: 'chapter',
      chapterId: 'ch-1',
      participantVisibility: 'organizers',
    });
  });

  it('a creator who lost event.add is refused', async () => {
    signInAs('active_member');
    const view = await events.addEvent(addInput());
    db.transaction(() => {
      const member = db.require('members', 'u-member', 'member');
      db.upsert('members', { ...member, memberType: 'parent' });
    });
    signInAs('active_member');
    await expect(events.update(view.id, addInput())).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('managers keep today’s rights: the Chairman edits and cancels any, the Secretary neither', async () => {
    signInAs('active_member');
    const view = await events.addEvent(addInput());
    signInAs('chapter_secretary');
    await expect(events.update(view.id, addInput())).rejects.toBeInstanceOf(ForbiddenError);
    await expect(events.cancel(view.id, 'No')).rejects.toBeInstanceOf(ForbiddenError);
    signInAsUser('u-s01');
    expect((await events.update(view.id, addInput())).id).toBe(view.id);
    await expect(events.cancel(view.id, 'No')).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('chapter_chairman');
    expect((await events.cancel(view.id, 'Not needed')).status).toBe('cancelled');
  });
});

describe('placeholders: prompts', () => {
  it('lists the chapter’s placeholders to the three roles and to nobody else', async () => {
    for (const userId of ['u-s01', 'u-officer', 'u-advisor']) {
      signInAsUser(userId);
      const list = await events.myEventPrompts();
      expect(list.items.map((i) => i.eventId)).toEqual([SPRING, SERVICE]);
      expect(list.total).toBe(2);
      expect(list.items[0]).toMatchObject({
        chapterId: 'ch-1',
        titleBg: 'Пролетна среща на обителта',
        titleEn: null,
        revision: 1,
      });
    }
    for (const persona of ['active_member', 'parent', 'chapter_treasurer'] as const) {
      signInAs(persona);
      expect(await events.myEventPrompts()).toEqual({ total: 0, items: [] });
    }
  });

  it('keeps another chapter’s placeholders apart and gives national ones to national holders', async () => {
    signInAsUser('u-p03');
    expect((await events.myEventPrompts()).items.map((i) => i.eventId)).toEqual([CH2]);
    signInAs('sysadmin');
    const all = await events.myEventPrompts();
    expect(all.items.map((i) => i.eventId)).toContain(NATIONAL);
    signInAs('national_coordinator');
    expect((await events.myEventPrompts()).items.map((i) => i.eventId)).not.toContain(NATIONAL);
  });

  it('leaves out a past placeholder and a cancelled one', async () => {
    db.transaction(() => {
      const spring = db.require('events', SPRING, 'event');
      db.upsert('events', {
        ...spring,
        startsAt: inDays(-5),
        endsAt: inDays(-5, 17),
      });
      const service = db.require('events', SERVICE, 'event');
      db.upsert('events', { ...service, status: 'cancelled' });
    });
    signInAs('chapter_secretary');
    expect(await events.myEventPrompts()).toEqual({ total: 0, items: [] });
  });
});

describe('placeholders: the first save wins', () => {
  it('completes a placeholder, bumps the revision, notifies nobody and empties the list for the others', async () => {
    signInAs('chapter_secretary');
    const view = await events.get(SPRING);
    expect(view.needsDetails).toBe(true);
    const notified = db.list('notifications').length;
    const filled = await events.fillEventDetails(SPRING, fillInput(view), view.revision);
    expect(filled).toMatchObject({ needsDetails: false, revision: 2 });
    expect(filled.translations.en?.title).toBe('Spring gathering');
    expect(db.list('notifications')).toHaveLength(notified);
    const [entry] = auditEntries('event.details_filled', SPRING);
    expect(entry?.metadata).toEqual({ eventId: SPRING, chapterId: 'ch-1' });
    signInAs('chapter_chairman');
    expect((await events.myEventPrompts()).items.map((i) => i.eventId)).toEqual([SERVICE]);
  });

  it('gives the second saver alreadyFilled with the time and no name', async () => {
    signInAs('chapter_chairman');
    const view = await events.get(SPRING);
    signInAs('chapter_secretary');
    await events.fillEventDetails(SPRING, fillInput(view), view.revision);
    signInAs('chapter_chairman');
    const error = await key(
      events.fillEventDetails(SPRING, fillInput(view, 'Other'), view.revision),
    );
    expect(error.reasonKey).toBe('eventsOpenDb.errors.alreadyFilled');
    expect(typeof error.params?.filledAt).toBe('string');
    expect(JSON.stringify(error.params)).not.toContain('Viktor');
    expect(db.require('events', SPRING, 'event').translations.en?.title).toBe('Spring gathering');
  });

  it('checks the permission first, then alreadyFilled, then the revision', async () => {
    signInAs('active_member');
    await expect(
      events.fillEventDetails(SPRING, fillInput(await events.get(SPRING)), 1),
    ).rejects.toMatchObject({
      permission: 'event.details.fill',
    });
    signInAs('chapter_secretary');
    const view = await events.get(SPRING);
    expect(
      (await key(events.fillEventDetails(SPRING, fillInput(view), view.revision + 4))).reasonKey,
    ).toBe('eventsOpenDb.errors.changedMeanwhile');
    await events.fillEventDetails(SPRING, fillInput(view), view.revision);
    // stale revision AND already filled: the filled answer wins
    expect(
      (await key(events.fillEventDetails(SPRING, fillInput(view), view.revision + 4))).reasonKey,
    ).toBe('eventsOpenDb.errors.alreadyFilled');
  });

  it('refuses an officer of another chapter and validates like a draft', async () => {
    signInAs('chapter_secretary');
    const spring = await events.get(SPRING);
    signInAsUser('u-p03');
    // another chapter's event is not even readable: 404, as in SQL
    await expect(events.fillEventDetails(SPRING, fillInput(spring), 1)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const view = await events.get(CH2);
    await expect(
      events.fillEventDetails(CH2, { ...fillInput(view), translations: {} }, view.revision),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('dismisses a placeholder with a reason, once, and a filled event cannot be dismissed', async () => {
    signInAs('chapter_secretary');
    const view = await events.get(SERVICE);
    await expect(events.dismissPlaceholder(SERVICE, '  ', view.revision)).rejects.toBeInstanceOf(
      ValidationError,
    );
    const dismissed = await events.dismissPlaceholder(SERVICE, 'It was a typo.', view.revision);
    expect(dismissed).toMatchObject({ status: 'cancelled', needsDetails: false });
    expect(auditEntries('event.placeholder_dismissed', SERVICE)).toHaveLength(1);
    expect(
      (await key(events.dismissPlaceholder(SERVICE, 'Again', dismissed.revision))).reasonKey,
    ).toBe('eventsOpenDb.errors.alreadyFilled');
    const spring = await events.get(SPRING);
    await events.fillEventDetails(SPRING, fillInput(spring), spring.revision);
    const filled = await events.get(SPRING);
    expect((await key(events.dismissPlaceholder(SPRING, 'Late', filled.revision))).reasonKey).toBe(
      'eventsOpenDb.errors.alreadyFilled',
    );
  });

  it('lets a system administrator complete a national placeholder', async () => {
    signInAs('sysadmin');
    const view = await events.get(NATIONAL);
    const filled = await events.fillEventDetails(NATIONAL, fillInput(view), view.revision);
    expect(filled.needsDetails).toBe(false);
    signInAs('chapter_secretary');
    await expect(events.fillEventDetails(NATIONAL, fillInput(view), 2)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
