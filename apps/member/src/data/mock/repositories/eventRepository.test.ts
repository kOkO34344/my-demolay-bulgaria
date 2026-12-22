import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';
import type { EventCreateInput, EventInput, EventView } from '@/domain';
import { clock, setClock } from '@/lib/clock';

import { SEED_IDS } from '../seed';
import { auditEntries, notificationsOf, signInAs, signInAsUser } from '../testing';

import { createMockEventRepository } from './eventRepository';

const events = createMockEventRepository();
const E = SEED_IDS.events;

function inDays(days: number, hours = 15): string {
  const d = new Date(clock.now().getTime() + days * 86_400_000);
  d.setUTCHours(hours, 0, 0, 0);
  return d.toISOString();
}

const newEvent = (overrides: Partial<EventCreateInput> = {}): EventCreateInput => ({
  translations: {
    en: {
      title: 'Board games night',
      summary: 'Games, snacks and good company.',
      description: 'Bring your favourite game.\n\nWe finish by 21:00.',
    },
    bg: {
      title: 'Вечер на настолните игри',
      summary: 'Игри, почерпка и добра компания.',
      description: 'Донесете любимата си игра.\n\nПриключваме до 21:00 ч.',
    },
  },
  scope: 'chapter',
  chapterId: 'ch-1',
  category: 'social',
  startsAt: inDays(9),
  endsAt: inDays(9, 18),
  location: {
    name: { en: 'Chapter hall', bg: 'Залата на обителта' },
    address: { en: '1 Demo Street, Sofia', bg: 'ул. „Демо“ 1, София' },
    online: false,
    url: null,
  },
  capacity: 20,
  registrationDeadline: inDays(8),
  participantVisibility: 'members',
  publish: true,
  ...overrides,
});

function inputOf(view: EventView): EventInput {
  return {
    translations: view.translations,
    scope: view.scope,
    chapterId: view.chapterId,
    category: view.category,
    startsAt: view.startsAt,
    endsAt: view.endsAt,
    location: view.location,
    capacity: view.capacity,
    registrationDeadline: view.registrationDeadline,
    participantVisibility: view.participantVisibility,
  };
}

const conflictKey = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictError);
  return (error as ConflictError).reasonKey;
};

describe('event repository — visibility', () => {
  it('member sees published national + own chapter events, never drafts or other chapters', async () => {
    signInAs('active_member');
    const upcoming = await events.list({ when: 'upcoming' });
    const ids = upcoming.map((e) => e.id);
    expect(ids).toEqual(expect.arrayContaining([E.memberCanRsvp, E.nationalConference, E.full]));
    expect(ids).not.toContain(E.draft);
    expect(ids).not.toContain('ev-ch2-football');
    expect(upcoming.every((e) => e.notes.length === 0)).toBe(true);
    expect([...upcoming].sort((a, b) => a.startsAt.localeCompare(b.startsAt))).toEqual(upcoming);
    const past = await events.list({ when: 'past' });
    expect(past.map((e) => e.id)).toContain(E.pastWithAttendance);
    await expect(events.get(E.draft)).rejects.toBeInstanceOf(NotFoundError);
    await expect(events.get('ev-ch2-football')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('organizers see drafts and notes in management views', async () => {
    signInAs('chapter_chairman');
    const managed = await events.list({ when: 'all', includeUnpublished: true });
    expect(managed.map((e) => e.id)).toContain(E.draft);
    expect(managed.some((e) => e.notes.length > 0)).toBe(true);
  });

  it('filters by scope, category, month and search', async () => {
    signInAs('active_member');
    const national = await events.list({ when: 'all', scope: 'national' });
    expect(national.every((e) => e.scope === 'national')).toBe(true);
    const ceremonies = await events.list({ when: 'all', category: 'ceremony' });
    expect(ceremonies.every((e) => e.category === 'ceremony')).toBe(true);
    const found = await events.list({ when: 'all', search: 'боулинг' });
    expect(found.map((e) => e.id)).toContain(E.full);
  });
});

describe('event repository — RSVP rules enforced server-side', () => {
  it('member replies to an open event; totals and myRsvp update', async () => {
    signInAs('active_member');
    const before = await events.participantTotals(E.memberCanRsvp);
    const view = await events.rsvp(E.memberCanRsvp, 'going');
    expect(view.myRsvp).toBe('going');
    expect(view.totals.going).toBe(before.going + 1);
    expect(await events.myRsvp(E.memberCanRsvp)).toMatchObject({
      userId: 'u-member',
      status: 'going',
    });
  });

  it('full event: "going" is rejected with event.full; maybe is accepted', async () => {
    signInAs('active_member');
    expect(await conflictKey(events.rsvp(E.full, 'going'))).toBe('messages.errors.eventFull');
    expect((await events.rsvp(E.full, 'maybe')).myRsvp).toBe('maybe');
  });

  it('rejects replies after the deadline, to cancelled events and to past events', async () => {
    signInAs('active_member');
    expect(await conflictKey(events.rsvp(E.deadlinePassed, 'going'))).toBe(
      'messages.errors.registrationClosed',
    );
    expect(await conflictKey(events.rsvp(E.cancelled, 'maybe'))).toBe(
      'messages.errors.eventCancelled',
    );
    expect(await conflictKey(events.rsvp(E.pastWithAttendance, 'not_going'))).toBe(
      'messages.errors.eventPast',
    );
  });

  it('switching from going frees a seat for someone else', async () => {
    signInAs('active_member');
    expect(await conflictKey(events.rsvp(E.full, 'going'))).toBe('messages.errors.eventFull');
    const holder = db.find('rsvps', (r) => r.eventId === E.full && r.status === 'going')[0];
    expect(holder).toBeDefined();
    db.update('rsvps', holder?.id ?? '', { status: 'maybe' });
    expect((await events.rsvp(E.full, 'going')).myRsvp).toBe('going');
    expect((await events.participantTotals(E.full)).isFull).toBe(true);
  });

  it('rejects an invalid status value', async () => {
    signInAs('active_member');
    await expect(events.rsvp(E.memberCanRsvp, 'yes' as unknown as 'going')).rejects.toBeInstanceOf(
      ValidationError,
    );
  });
});

describe('event repository — organizer commands', () => {
  it('the Chapter Chairman creates and publishes a chapter event → audit + chapter notified', async () => {
    signInAs('chapter_chairman');
    const view = await events.create(newEvent());
    expect(view).toMatchObject({
      status: 'published',
      organizerId: 'u-advisor',
      chapterId: 'ch-1',
    });
    expect(auditEntries('event.created', view.id)).toHaveLength(1);
    expect(auditEntries('event.published', view.id)).toHaveLength(1);
    expect(notificationsOf('u-member')[0]).toMatchObject({
      category: 'events',
      link: { to: `/events/${view.id}`, entityType: 'event', entityId: view.id },
    });
    expect(notificationsOf('u-p01').some((n) => n.link?.entityId === view.id)).toBe(false);
  });

  it('drafts can be incomplete but cannot be published until EN and BG are complete', async () => {
    signInAs('chapter_chairman');
    const draft = await events.create(
      newEvent({ publish: false, translations: { en: newEvent().translations.en } }),
    );
    expect(draft.status).toBe('draft');
    const error = await events.publish(draft.id).catch((e: unknown) => e);
    expect((error as ValidationError).fieldErrors).toEqual({
      'translations.bg.title': 'validation.translationMissingBg',
    });
  });

  it('members cannot create; the Master Councillor drafts chapter events but cannot approve or cancel', async () => {
    signInAs('active_member');
    await expect(events.create(newEvent())).rejects.toBeInstanceOf(ForbiddenError);
    signInAs('chapter_secretary');
    await expect(events.create(newEvent())).rejects.toBeInstanceOf(ForbiddenError);
    signInAsUser('u-s01'); // Master Councillor of ch-1 (position mapping → ch_mc)
    const draft = await events.create(newEvent({ publish: false }));
    expect(draft.status).toBe('draft');
    await expect(events.publish(draft.id)).rejects.toMatchObject({ permission: 'event.approve' });
    await expect(
      events.create(newEvent({ scope: 'national', chapterId: null })),
    ).rejects.toMatchObject({ permission: 'event.create' });
    await expect(events.cancel(E.memberGoing, 'Rain')).rejects.toMatchObject({
      permission: 'event.cancel',
    });
  });

  it('advisor cancels → people who replied going/maybe are notified', async () => {
    signInAs('chapter_chairman');
    const before = notificationsOf('u-member').length;
    const view = await events.cancel(E.memberGoing, 'The hall is unavailable.');
    expect(view).toMatchObject({
      status: 'cancelled',
      cancelledReason: 'The hall is unavailable.',
    });
    expect(notificationsOf('u-member')).toHaveLength(before + 1);
    expect(notificationsOf('u-member')[0]?.title).toMatchObject({
      key: 'messages.notifications.eventCancelled.title',
    });
    expect(auditEntries('event.cancelled', E.memberGoing)).toHaveLength(1);
    expect(await conflictKey(events.cancel(E.memberGoing, 'again'))).toBe(
      'eventsDb.errors.invalidTransition',
    );
  });

  it('a material update notifies interested members and audits capacity/visibility changes', async () => {
    signInAs('chapter_chairman');
    const current = await events.get(E.memberGoing);
    const before = notificationsOf('u-member').length;
    await events.update(E.memberGoing, {
      ...inputOf(current),
      startsAt: new Date(Date.parse(current.startsAt) + 3_600_000).toISOString(),
      endsAt: new Date(Date.parse(current.endsAt) + 3_600_000).toISOString(),
      capacity: 30,
      participantVisibility: 'organizers',
    });
    expect(notificationsOf('u-member')).toHaveLength(before + 1);
    expect(auditEntries('event.updated', E.memberGoing)).toHaveLength(1);
    expect(auditEntries('event.updated', E.memberGoing)[0]?.metadata.fields).toEqual([
      'schedule',
      'capacity',
      'participantVisibility',
    ]);
    expect(auditEntries('event.capacity_changed', E.memberGoing)).toHaveLength(1);
    expect(auditEntries('event.visibility_changed', E.memberGoing)).toHaveLength(1);
  });

  it('capacity can never drop below the number of members going', async () => {
    signInAs('chapter_chairman');
    const error = await events.setCapacity(E.almostFull, 5).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors.capacity).toBe(
      'messages.validation.capacityBelowGoing|{"count":10}',
    );
    const view = await events.setCapacity(E.almostFull, 14);
    expect(view.totals).toMatchObject({ capacity: 14, spotsLeft: 4 });
    expect(auditEntries('event.capacity_changed', E.almostFull)).toHaveLength(1);
    expect((await events.setCapacity(E.almostFull, null)).totals.spotsLeft).toBeNull();
  });

  it('participant visibility setting is enforced', async () => {
    signInAs('active_member');
    await expect(events.listParticipants(E.almostFull)).rejects.toMatchObject({
      permission: 'event.participants.read',
    });
    const list = await events.listParticipants(E.memberGoing);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((p) => p.status !== 'not_going')).toBe(true);
    expect(Object.keys(list[0]?.person ?? {}).sort()).toEqual(['avatarUrl', 'displayName', 'id']);
    signInAs('chapter_chairman');
    const organizerView = await events.listParticipants(E.almostFull);
    expect(organizerView.filter((p) => p.status === 'going')).toHaveLength(10);
    const auditBefore = auditEntries('event.visibility_changed', E.almostFull).length;
    const view = await events.setParticipantVisibility(E.almostFull, 'members');
    expect(view.participantVisibility).toBe('members');
    const audit = auditEntries('event.visibility_changed', E.almostFull);
    expect(audit).toHaveLength(auditBefore + 1);
    expect(audit[0]?.actorId).toBe('u-advisor');
  });

  it('attendance: recorded only after the start, by the Secretary, and audited', async () => {
    signInAs('active_member');
    await expect(events.listAttendance(E.pastWithoutAttendance)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    signInAs('chapter_secretary');
    const sheet = await events.listAttendance(E.pastWithoutAttendance);
    expect(sheet.length).toBeGreaterThan(5);
    expect(sheet.every((row) => row.record === null)).toBe(true);
    const updated = await events.recordAttendance(E.pastWithoutAttendance, [
      { userId: 'u-member', status: 'present' },
      { userId: 'u-s05', status: 'excused' },
    ]);
    expect(updated.find((r) => r.person.id === 'u-member')?.record).toMatchObject({
      status: 'present',
      recordedBy: 'u-officer',
    });
    expect(auditEntries('attendance.recorded', E.pastWithoutAttendance)[0]?.metadata).toMatchObject(
      {
        count: 2,
        present: 1,
      },
    );
    expect(
      await conflictKey(
        events.recordAttendance(E.memberCanRsvp, [{ userId: 'u-member', status: 'present' }]),
      ),
    ).toBe('messages.errors.attendanceNotStarted');
    await expect(
      events.recordAttendance(E.pastWithoutAttendance, [{ userId: 'u-p01', status: 'present' }]),
    ).rejects.toMatchObject({ formErrorKey: 'messages.errors.attendanceNotEligible' });
  });

  it('organizer notes are private to managers', async () => {
    signInAs('chapter_chairman');
    const note = await events.addNote(E.memberCanRsvp, 'Order the certificates.');
    expect(note).toMatchObject({ authorId: 'u-advisor', body: 'Order the certificates.' });
    expect((await events.get(E.memberCanRsvp)).notes.map((n) => n.id)).toContain(note.id);
    signInAs('active_member');
    expect((await events.get(E.memberCanRsvp)).notes).toEqual([]);
    await expect(events.addNote(E.memberCanRsvp, 'hi')).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('writes the changed fields of an audit row as an array that the audit screens render', async () => {
    signInAs('chapter_chairman');
    const created = await events.create(newEvent({ publish: false }));
    await events.setImage(created.id, { src: 'data:image/png;base64,iVBORw0KGgo=' });
    const row = auditEntries('event.updated', created.id)[0];
    expect(Array.isArray(row?.metadata.fields)).toBe(true);
    expect(row?.metadata.fields).toEqual(['image']);
  });

  it('exports an .ics file for visible events', async () => {
    signInAs('active_member');
    const ics = await events.exportCalendar(E.nationalConference);
    expect(ics.mimeType).toBe('text/calendar');
    expect(ics.fileName).toBe(`demolay-${E.nationalConference}.ics`);
    expect(ics.content).toContain('BEGIN:VCALENDAR');
    expect(ics.content).toMatch(/SUMMARY:.+/);
    expect(ics.content).toContain('END:VCALENDAR');
  });
});

describe('event repository: M3 alignment (M2b.1)', () => {
  it('create_event with publish needs event.approve: a Master Councillor is refused and nothing is written', async () => {
    signInAsUser('u-s01');
    const before = db.list('events').length;
    await expect(events.create(newEvent({ publish: true }))).rejects.toMatchObject({
      permission: 'event.approve',
    });
    expect(db.list('events')).toHaveLength(before);
    expect((await events.create(newEvent({ publish: false }))).status).toBe('draft');
  });

  it('wrong-state commands are conflicts after the permission check (PT409)', async () => {
    signInAs('chapter_chairman');
    const key = 'eventsDb.errors.invalidTransition';
    expect(await conflictKey(events.publish(E.memberGoing))).toBe(key);
    expect(await conflictKey(events.cancel(E.draft, 'Rain'))).toBe(key);
    await events.cancel(E.memberGoing, 'Rain');
    expect(
      await conflictKey(events.update(E.memberGoing, inputOf(await events.get(E.memberGoing)))),
    ).toBe(key);
    expect(await conflictKey(events.setCapacity(E.memberGoing, 30))).toBe(key);
    expect(await conflictKey(events.setParticipantVisibility(E.memberGoing, 'members'))).toBe(key);
    expect(await conflictKey(events.addNote(E.memberGoing, 'Late note'))).toBe(key);
    expect(await conflictKey(events.setImage(E.memberGoing, null))).toBe(key);
    signInAs('chapter_secretary');
    // Permission is checked before state: a caller without event.update gets 403, not 409.
    await expect(events.addNote(E.memberGoing, 'x')).rejects.toBeInstanceOf(ForbiddenError);
    await expect(events.publish(E.memberGoing)).rejects.toMatchObject({
      permission: 'event.approve',
    });
  });

  it('setImage stores a validated data URL, removes it with null, and is audited without notifying', async () => {
    signInAs('chapter_chairman');
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const notificationsBefore = notificationsOf('u-member').length;
    const view = await events.setImage(E.memberGoing, { src: png });
    expect(view.imageUrl).toBe(png);
    expect(auditEntries('event.updated', E.memberGoing)[0]?.metadata.fields).toEqual(['image']);
    expect((await events.setImage(E.memberGoing, null)).imageUrl).toBeNull();
    expect(notificationsOf('u-member')).toHaveLength(notificationsBefore);
    await expect(
      events.setImage(E.memberGoing, { src: 'https://x.test/a.png' }),
    ).rejects.toBeInstanceOf(ValidationError);
    signInAs('active_member');
    await expect(events.setImage(E.memberGoing, null)).rejects.toMatchObject({
      permission: 'event.update',
    });
  });

  it('moving an event with organizer notes to another chapter is refused (moveBlocked)', async () => {
    signInAs('sysadmin');
    const current = await events.get(E.memberGoing);
    expect(current.notes.length).toBeGreaterThan(0);
    expect(
      await conflictKey(events.update(E.memberGoing, { ...inputOf(current), chapterId: 'ch-2' })),
    ).toBe('eventsDb.errors.moveBlocked');
    const free = await events.get(E.draft);
    expect(free.notes).toHaveLength(0);
    expect((await events.update(E.draft, { ...inputOf(free), chapterId: 'ch-2' })).chapterId).toBe(
      'ch-2',
    );
  });

  it('only a material change notifies going and maybe repliers', async () => {
    signInAs('chapter_chairman');
    const current = await events.get(E.memberGoing);
    const before = notificationsOf('u-member').length;
    await events.update(E.memberGoing, {
      ...inputOf(current),
      translations: {
        ...current.translations,
        en: { ...current.translations.en!, title: 'Renamed' },
      },
      capacity: 40,
    });
    expect(notificationsOf('u-member')).toHaveLength(before);
    expect(auditEntries('event.updated', E.memberGoing)[0]?.metadata.fields).toEqual([
      'title',
      'capacity',
    ]);
    await events.update(E.memberGoing, {
      ...inputOf(current),
      location: { ...current.location, name: { en: 'New hall', bg: 'Нова зала' } },
    });
    expect(notificationsOf('u-member')).toHaveLength(before + 1);
  });

  it('the meeting link reaches organizers and people who replied going or maybe, nobody else', async () => {
    signInAs('chapter_chairman');
    const draft = await events.create(
      newEvent({
        publish: true,
        location: {
          name: { en: 'Online', bg: 'Онлайн' },
          address: { en: '', bg: '' },
          online: true,
          url: 'https://meet.example.org/a',
        },
      }),
    );
    expect((await events.get(draft.id)).location.url).toBe('https://meet.example.org/a');
    signInAs('active_member');
    expect((await events.get(draft.id)).location.url).toBeNull();
    await events.rsvp(draft.id, 'maybe');
    expect((await events.get(draft.id)).location.url).toBe('https://meet.example.org/a');
    await events.rsvp(draft.id, 'not_going');
    expect((await events.get(draft.id)).location.url).toBeNull();
  });

  it('search covers titles and summaries only, not the location name', async () => {
    signInAs('chapter_chairman');
    const created = await events.create(
      newEvent({
        location: {
          name: { en: 'Zzyzx Pavilion', bg: 'Павилион Зизикс' },
          address: { en: '', bg: '' },
          online: false,
          url: null,
        },
      }),
    );
    expect(await events.list({ when: 'all', search: 'Zzyzx' })).toEqual([]);
    expect((await events.list({ when: 'all', search: 'настолните' })).map((e) => e.id)).toContain(
      created.id,
    );
  });
});

describe('event repository: obligatory days (M2b.1)', () => {
  it('create and update accept one day or null; unknown values are a field error; update keeps the value', async () => {
    signInAs('chapter_chairman');
    const created = await events.create(newEvent({ obligatoryDay: 'educational' }));
    expect(created.obligatoryDay).toBe('educational');
    const kept = await events.update(created.id, inputOf(created));
    expect(kept.obligatoryDay).toBe('educational');
    const cleared = await events.update(created.id, { ...inputOf(created), obligatoryDay: null });
    expect(cleared.obligatoryDay).toBeNull();
    expect(auditEntries('event.updated', created.id).map((a) => a.metadata.fields)).toContainEqual([
      'obligatoryDay',
    ]);
    const error = await events
      .create(newEvent({ obligatoryDay: 'nope' as never }))
      .catch((e: unknown) => e);
    expect((error as ValidationError).fieldErrors.obligatoryDay).toBe('validation.selectOption');
  });

  it('a tag change notifies nobody', async () => {
    signInAs('chapter_chairman');
    const current = await events.get(E.memberGoing);
    const before = notificationsOf('u-member').length;
    await events.update(E.memberGoing, { ...inputOf(current), obligatoryDay: 'parents' });
    expect(notificationsOf('u-member')).toHaveLength(before);
  });

  it('obligatoryDayEvents returns published, tagged events of the Sofia year, earliest first', async () => {
    setClock(new Date('2026-06-15T09:00:00Z'));
    signInAs('active_member');
    const rows = await events.obligatoryDayEvents(2026);
    expect(rows.map((r) => r.eventId)).toEqual(
      expect.arrayContaining(
        [E.almostFull, E.pastWithoutAttendance, 'ev-ch2-past-wreath'].filter(
          (id) => id !== 'ev-ch2-past-wreath',
        ),
      ),
    );
    expect(rows.map((r) => r.startsAt)).toEqual([...rows.map((r) => r.startsAt)].sort());
    expect(rows.every((r) => r.day)).toBe(true);
    expect(rows.some((r) => r.eventId === 'ev-ch2-past-wreath')).toBe(false);
    signInAs('national_coordinator');
    expect(
      (await events.obligatoryDayEvents(2026)).some((r) => r.eventId === 'ev-ch2-past-wreath'),
    ).toBe(true);
  });

  it('excludes drafts and cancelled events and respects Sofia year boundaries', async () => {
    signInAs('chapter_chairman');
    const inSofia = async (startsAt: string, year: number) => {
      const created = await events.create(
        newEvent({
          obligatoryDay: 'patriots',
          startsAt,
          endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
          registrationDeadline: null,
        }),
      );
      return (await events.obligatoryDayEvents(year)).some((r) => r.eventId === created.id);
    };
    // 2027-01-01 00:00 Sofia (UTC+2) is 2026-12-31 22:00Z; 2026-12-31 23:59 Sofia is 21:59Z.
    expect(await inSofia('2026-12-31T22:00:00.000Z', 2027)).toBe(true);
    expect(await inSofia('2026-12-31T22:00:00.000Z', 2026)).toBe(false);
    expect(await inSofia('2026-12-31T21:59:00.000Z', 2026)).toBe(true);
    const draft = await events.create(newEvent({ obligatoryDay: 'patriots', publish: false }));
    const year = Number(draft.startsAt.slice(0, 4));
    expect((await events.obligatoryDayEvents(year)).some((r) => r.eventId === draft.id)).toBe(
      false,
    );
    const cancelled = await events.create(newEvent({ obligatoryDay: 'patriots' }));
    await events.cancel(cancelled.id, 'Rain');
    expect((await events.obligatoryDayEvents(year)).some((r) => r.eventId === cancelled.id)).toBe(
      false,
    );
  });

  it('rejects a year outside 2000 to 2100', async () => {
    signInAs('active_member');
    await expect(events.obligatoryDayEvents(1999)).rejects.toMatchObject({
      fieldErrors: { year: 'validation.invalid' },
    });
    await expect(events.obligatoryDayEvents(2101)).rejects.toBeInstanceOf(ValidationError);
  });
});
