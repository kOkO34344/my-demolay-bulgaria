import { describe, expect, it } from 'vitest';

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/data/errors';
import { db } from '@/data/store';

import { SEED_IDS } from '../seed';
import { auditEntries, signInAs } from '../testing';

import { createMockEventRepository } from './eventRepository';

const events = createMockEventRepository();
const E = SEED_IDS.events;
const PARENTS_EVENING = E.pastWithoutAttendance;

describe('attendance: eligibility and sheets', () => {
  it('lists the chapter roster without parents (14 rows for the parents evening)', async () => {
    signInAs('chapter_secretary');
    const sheet = await events.listAttendance(PARENTS_EVENING);
    const ids = sheet.map((row) => row.person.id);
    expect(sheet).toHaveLength(14);
    for (const parent of ['u-par1', 'u-par2', 'u-parent']) expect(ids).not.toContain(parent);
    expect(sheet.every((row) => row.record === null)).toBe(true);
  });

  it('excludes inactive members and parents, even with an RSVP', async () => {
    signInAs('chapter_secretary');
    const before = await events.listAttendance(PARENTS_EVENING);
    const target = before.find((row) => row.rsvp === null)!.person.id;
    db.update('users', target, (u) => ({ ...u, status: 'suspended' }));
    const after = await events.listAttendance(PARENTS_EVENING);
    expect(after.map((row) => row.person.id)).not.toContain(target);
    // An RSVP from a parent does not bring them onto the sheet (same predicate as the roster).
    db.upsert('rsvps', {
      id: 'rsvp-test',
      eventId: PARENTS_EVENING,
      userId: 'u-par1',
      status: 'going',
      respondedAt: '2026-01-01T00:00:00.000Z',
    } as never);
    const withRsvp = await events.listAttendance(PARENTS_EVENING);
    expect(withRsvp.map((row) => row.person.id)).not.toContain('u-par1');
  });

  it('a national event lists only RSVP and record holders (8 rows, 7 recorded)', async () => {
    signInAs('national_coordinator');
    const sheet = await events.listAttendance('ev-nat-past-portal-briefing');
    expect(sheet).toHaveLength(8);
    expect(sheet.filter((row) => row.record).length).toBe(7);
  });

  it('pins the seeded sheets of the chapter events', async () => {
    signInAs('national_coordinator');
    const wreath = await events.listAttendance('ev-ch2-past-wreath');
    expect([wreath.length, wreath.filter((r) => r.record).length]).toEqual([6, 6]);
    const meeting = await events.listAttendance(E.pastWithAttendance);
    expect([meeting.length, meeting.filter((r) => r.record).length]).toEqual([14, 12]);
    const food = await events.listAttendance('ev-ch1-past-food-drive');
    expect([food.length, food.filter((r) => r.record).length]).toEqual([14, 8]);
  });

  it('answers the officer and the advisor: permission_denied for a national event, not found otherwise', async () => {
    for (const persona of ['chapter_secretary', 'chapter_chairman'] as const) {
      signInAs(persona);
      await expect(events.listAttendance('ev-nat-past-portal-briefing')).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(events.listAttendance('ev-ch2-past-wreath')).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(events.listAttendance('ev-nope')).rejects.toBeInstanceOf(NotFoundError);
    }
  });

  it('gates the sheet by attendance.read for a visible event', async () => {
    signInAs('active_member');
    await expect(events.listAttendance(E.pastWithAttendance)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe('attendance: recording', () => {
  it('returns the full sheet and audits counts only', async () => {
    signInAs('chapter_secretary');
    const sheet = await events.recordAttendance(PARENTS_EVENING, [
      { userId: 'u-member', status: 'present' },
      { userId: 'u-s05', status: 'excused' },
      { userId: 'u-s06', status: 'absent' },
    ]);
    expect(sheet).toHaveLength(14);
    const entry = auditEntries('attendance.recorded', PARENTS_EVENING)[0];
    expect(entry?.metadata).toEqual({ count: 3, present: 1, absent: 1, excused: 1 });
    expect(JSON.stringify(entry)).not.toContain('u-member');
  });

  it('checks permission before state', async () => {
    signInAs('active_member');
    const denied = await events
      .recordAttendance(E.cancelled, [{ userId: 'u-member', status: 'present' }])
      .catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(ForbiddenError);
    signInAs('chapter_secretary');
    const conflict = await events
      .recordAttendance(E.cancelled, [{ userId: 'u-member', status: 'present' }])
      .catch((e: unknown) => e);
    expect(conflict).toBeInstanceOf(ConflictError);
    expect((conflict as ConflictError).reasonKey).toBe('eventsDb.errors.invalidTransition');
  });

  it('refuses an event that has not started with a Conflict', async () => {
    signInAs('chapter_secretary');
    const error = await events
      .recordAttendance(E.memberCanRsvp, [{ userId: 'u-member', status: 'present' }])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).reasonKey).toBe('messages.errors.attendanceNotStarted');
  });

  it('rejects parents with a records field error and writes nothing', async () => {
    signInAs('chapter_secretary');
    const error = await events
      .recordAttendance(PARENTS_EVENING, [
        { userId: 'u-member', status: 'present' },
        { userId: 'u-parent', status: 'present' },
      ])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      records: 'messages.errors.attendanceNotEligible',
    });
    const sheet = await events.listAttendance(PARENTS_EVENING);
    expect(sheet.every((row) => row.record === null)).toBe(true);
  });

  it('lets a later save change a status', async () => {
    signInAs('chapter_secretary');
    await events.recordAttendance(E.pastWithAttendance, [{ userId: 'u-member', status: 'absent' }]);
    const sheet = await events.recordAttendance(E.pastWithAttendance, [
      { userId: 'u-member', status: 'excused' },
    ]);
    expect(sheet.find((row) => row.person.id === 'u-member')?.record?.status).toBe('excused');
  });
});
