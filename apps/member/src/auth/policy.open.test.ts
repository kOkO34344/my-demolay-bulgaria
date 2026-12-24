import { describe, expect, it } from 'vitest';

import { buildSubject, roleSubject } from '@/test/subjects';

import { bindPolicy } from './boundPolicy';
import {
  canCancelOwnOrAnyEvent,
  canEditEvent,
  canFillEventDetails,
  canManageEvent,
  isOwnOpenEvent,
  type EventLike,
} from './policy';
import { canAccessRoute } from './routeAccess';

const NOW = new Date('2026-10-12T09:00:00.000Z');

const openEvent = (overrides: Partial<EventLike & { needsDetails: boolean }> = {}) => ({
  status: 'published' as const,
  scope: 'chapter' as const,
  chapterId: 'ch-1',
  participantVisibility: 'organizers' as const,
  organizerId: 'u-test',
  createdBy: 'u-test',
  addedByMember: true,
  ...overrides,
});

describe('the creator of a member-added event (M2i)', () => {
  const creator = buildSubject('active', []);

  it('edits and cancels only their own member-added event in their chapter', () => {
    expect(isOwnOpenEvent(creator, openEvent(), NOW)).toBe(true);
    expect(canEditEvent(creator, openEvent(), NOW)).toBe(true);
    expect(canCancelOwnOrAnyEvent(creator, openEvent(), NOW)).toBe(true);
    // someone else's, a staff-created one, another chapter
    expect(canEditEvent(creator, openEvent({ createdBy: 'u-other' }), NOW)).toBe(false);
    expect(canEditEvent(creator, openEvent({ addedByMember: false }), NOW)).toBe(false);
    expect(canEditEvent(creator, openEvent({ chapterId: 'ch-2' }), NOW)).toBe(false);
    expect(canCancelOwnOrAnyEvent(creator, openEvent({ addedByMember: false }), NOW)).toBe(false);
  });

  it('cannot edit a cancelled event and cannot cancel an event that is not published', () => {
    expect(canEditEvent(creator, openEvent({ status: 'cancelled' }), NOW)).toBe(false);
    expect(canCancelOwnOrAnyEvent(creator, openEvent({ status: 'cancelled' }), NOW)).toBe(false);
  });

  it('loses the rights with event.add (a parent, or a senior without an office)', () => {
    expect(canEditEvent(buildSubject('parent', []), openEvent(), NOW)).toBe(false);
    expect(canEditEvent(buildSubject('senior', []), openEvent(), NOW)).toBe(false);
    expect(
      canEditEvent(buildSubject('active', [], { accountStatus: 'suspended' }), openEvent(), NOW),
    ).toBe(false);
  });

  it('does not become a manager: no notes, no publish', () => {
    expect(canManageEvent(creator, openEvent(), NOW)).toBe(false);
  });

  it('keeps the managers’ rights: Master Councillor edits, Chairman edits and cancels, Secretary neither', () => {
    const mc = roleSubject('ch_mc');
    const chairman = roleSubject('ch_chairman');
    const secretary = roleSubject('ch_sec');
    const other = openEvent({ createdBy: 'u-someone' });
    expect(canEditEvent(mc, other, NOW)).toBe(true);
    expect(canCancelOwnOrAnyEvent(mc, other, NOW)).toBe(false);
    expect(canEditEvent(chairman, other, NOW)).toBe(true);
    expect(canCancelOwnOrAnyEvent(chairman, other, NOW)).toBe(true);
    expect(canEditEvent(secretary, other, NOW)).toBe(false);
    expect(canCancelOwnOrAnyEvent(secretary, other, NOW)).toBe(false);
  });

  it('opens the editor route to event.add holders, and the page checks the event', () => {
    expect(canAccessRoute(creator, 'eventEdit')).toBe(true);
    expect(canAccessRoute(buildSubject('parent', []), 'eventEdit')).toBe(false);
    expect(canAccessRoute(creator, 'eventAdd')).toBe(true);
    expect(canAccessRoute(creator, 'eventsFill')).toBe(false);
  });

  it('is bound for the screens', () => {
    const bound = bindPolicy(creator);
    expect(bound.canEditEvent(openEvent())).toBe(true);
    expect(bound.canCancelOwnOrAnyEvent(openEvent())).toBe(true);
    expect(bound.isOwnOpenEvent(openEvent())).toBe(true);
  });
});

describe('completing a placeholder (M2i)', () => {
  const placeholder = { ...openEvent({ needsDetails: true }), addedByMember: false };

  it('is for the Master Councillor, Chairman and Secretary of the chapter', () => {
    for (const role of ['ch_mc', 'ch_chairman', 'ch_sec'] as const) {
      expect(canFillEventDetails(roleSubject(role), placeholder, NOW), role).toBe(true);
    }
    expect(canFillEventDetails(roleSubject('ch_treas'), placeholder, NOW)).toBe(false);
    expect(canFillEventDetails(buildSubject('active', []), placeholder, NOW)).toBe(false);
    expect(canFillEventDetails(buildSubject('parent', []), placeholder, NOW)).toBe(false);
  });

  it('is for one chapter only, and only while the event waits for its details', () => {
    expect(
      canFillEventDetails(roleSubject('ch_sec'), { ...placeholder, chapterId: 'ch-2' }, NOW),
    ).toBe(false);
    expect(
      canFillEventDetails(roleSubject('ch_sec'), { ...placeholder, needsDetails: false }, NOW),
    ).toBe(false);
    expect(
      canFillEventDetails(roleSubject('ch_sec'), { ...placeholder, status: 'cancelled' }, NOW),
    ).toBe(false);
  });

  it('is for national staff on a placeholder with no chapter', () => {
    const national = { ...placeholder, scope: 'national' as const, chapterId: null };
    expect(canFillEventDetails(roleSubject('nat_sec'), national, NOW)).toBe(true);
    expect(canFillEventDetails(roleSubject('exec_director'), national, NOW)).toBe(true);
    expect(canFillEventDetails(roleSubject('ch_sec'), national, NOW)).toBe(false);
  });
});
