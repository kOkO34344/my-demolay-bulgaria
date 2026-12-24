import { describe, expect, it } from 'vitest';

import { ConflictError, ValidationError } from '@/data/errors';
import type { EventPrompt } from '@/domain';

import { emptyEventForm } from './eventForm';
import {
  filledAtOfConflict,
  isPlaceholderPrompt,
  nextPrompt,
  placeholderConflict,
  promptTitle,
  toFillInput,
} from './placeholderView';

const NOW = new Date('2027-03-10T09:00:00.000Z');
const prompt = (id: string, over: Partial<EventPrompt> = {}): EventPrompt => ({
  eventId: id,
  chapterId: 'ch-1',
  scope: 'chapter',
  startsAt: '2027-04-01T10:00:00.000Z',
  titleBg: null,
  titleEn: null,
  revision: 1,
  ...over,
});

describe('isPlaceholderPrompt', () => {
  const base = {
    needsDetails: true,
    status: 'published' as const,
    endsAt: '2027-04-01T12:00:00.000Z',
  };
  it('is true for an upcoming placeholder that is not cancelled', () => {
    expect(isPlaceholderPrompt(base, NOW)).toBe(true);
  });
  it('is false once filled, cancelled or past', () => {
    expect(isPlaceholderPrompt({ ...base, needsDetails: false }, NOW)).toBe(false);
    expect(isPlaceholderPrompt({ ...base, status: 'cancelled' }, NOW)).toBe(false);
    expect(isPlaceholderPrompt({ ...base, endsAt: '2027-03-01T12:00:00.000Z' }, NOW)).toBe(false);
  });
});

describe('conflicts', () => {
  it('tells the two conflicts apart from the error key', () => {
    expect(placeholderConflict(new ConflictError('eventsOpenDb.errors.alreadyFilled'))).toBe(
      'alreadyFilled',
    );
    expect(placeholderConflict(new ConflictError('eventsOpenDb.errors.changedMeanwhile'))).toBe(
      'changedMeanwhile',
    );
    expect(placeholderConflict(new ConflictError('eventsDb.errors.invalidTransition'))).toBeNull();
    expect(placeholderConflict(new ValidationError({}))).toBeNull();
    expect(placeholderConflict(new Error('x'))).toBeNull();
  });

  it('reads the time from the conflict params and never a person', () => {
    const error = new ConflictError('eventsOpenDb.errors.alreadyFilled', {
      filledAt: '2027-03-09T10:00:00.000Z',
    });
    expect(filledAtOfConflict(error)).toBe('2027-03-09T10:00:00.000Z');
    expect(filledAtOfConflict(new ConflictError('eventsOpenDb.errors.alreadyFilled'))).toBeNull();
    expect(filledAtOfConflict(new Error('x'))).toBeNull();
  });
});

describe('promptTitle', () => {
  it('prefers the app language and falls back to the other', () => {
    expect(promptTitle(prompt('a', { titleBg: 'Среща', titleEn: 'Meeting' }), 'en')).toBe(
      'Meeting',
    );
    expect(promptTitle(prompt('a', { titleBg: 'Среща', titleEn: null }), 'en')).toBe('Среща');
    expect(promptTitle(prompt('a', { titleBg: '  ', titleEn: null }), 'bg')).toBeNull();
  });
});

describe('nextPrompt', () => {
  const items = [prompt('a'), prompt('b'), prompt('c')];
  it('moves to the one after, wraps to the first, and ends with none', () => {
    expect(nextPrompt(items, 'a')?.eventId).toBe('b');
    expect(nextPrompt(items, 'c')?.eventId).toBe('a');
    expect(nextPrompt(items, null)?.eventId).toBe('a');
    expect(nextPrompt([prompt('a')], 'a')).toBeNull();
    expect(nextPrompt([], null)).toBeNull();
  });
});

describe('toFillInput', () => {
  it('keeps the placeholder’s own scope and sets nothing a member may not', () => {
    const values = {
      ...emptyEventForm('ch-1'),
      startDate: '2027-04-01',
      startTime: '10:00',
      endDate: '2027-04-01',
      endTime: '12:00',
    };
    expect(toFillInput(values, { chapterId: 'ch-1' })).toMatchObject({
      scope: 'chapter',
      chapterId: 'ch-1',
      capacity: null,
      participantVisibility: 'organizers',
    });
    expect(toFillInput(values, { chapterId: null })).toMatchObject({
      scope: 'national',
      chapterId: null,
    });
  });
});
