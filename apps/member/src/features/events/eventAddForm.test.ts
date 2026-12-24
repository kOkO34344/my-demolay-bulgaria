import { describe, expect, it } from 'vitest';

import { ConflictError, ValidationError } from '@/data/errors';
import { DB_LIMITS } from '@/domain/limits';

import {
  addErrorMessageKey,
  addEventWindow,
  emptyAddForm,
  nestErrors,
  toAddInput,
  validateAddForm,
} from './eventAddForm';
import type { EventFormValues } from './eventForm';

const NOW = new Date('2027-03-10T09:00:00.000Z');

function filled(overrides: Partial<EventFormValues> = {}): EventFormValues {
  return {
    ...emptyAddForm('ch-1'),
    translations: {
      en: { title: '', summary: '', description: '' },
      bg: { title: 'Разходка', summary: '', description: '' },
    },
    startDate: '2027-03-20',
    startTime: '10:00',
    endDate: '2027-03-20',
    endTime: '12:00',
    ...overrides,
  };
}

describe('addEventWindow', () => {
  it('runs from one day back to 548 days ahead, as Sofia dates', () => {
    expect(DB_LIMITS.EVENT_ADD_MAX_DAYS_BACK).toBe(1);
    expect(DB_LIMITS.EVENT_ADD_MAX_DAYS_AHEAD).toBe(548);
    expect(addEventWindow(NOW)).toEqual({ min: '2027-03-09', max: '2028-09-08' });
  });
});

describe('validateAddForm', () => {
  it('accepts one language, no place and no description', () => {
    expect(validateAddForm(filled(), NOW)).toEqual({});
  });

  it('needs a title in one language', () => {
    const errors = validateAddForm(
      filled({
        translations: {
          en: { title: '', summary: '', description: 'Only a description' },
          bg: { title: '', summary: '', description: '' },
        },
      }),
      NOW,
    );
    expect(Object.keys(errors).some((path) => path.startsWith('translations.'))).toBe(true);
  });

  it('holds the start date to the window, on both edges', () => {
    expect(
      validateAddForm(filled({ startDate: '2027-03-09', endDate: '2027-03-09' }), NOW),
    ).toEqual({});
    expect(
      validateAddForm(filled({ startDate: '2027-03-08', endDate: '2027-03-08' }), NOW).startDate,
    ).toBe('eventsOpenDb.errors.dateWindow');
    expect(
      validateAddForm(filled({ startDate: '2028-09-08', endDate: '2028-09-08' }), NOW),
    ).toEqual({});
    expect(
      validateAddForm(filled({ startDate: '2028-09-09', endDate: '2028-09-09' }), NOW).startDate,
    ).toBe('eventsOpenDb.errors.dateWindow');
  });

  it('skips the window for a placeholder, which keeps its imported date', () => {
    const past = filled({ startDate: '2027-01-01', endDate: '2027-01-01' });
    expect(validateAddForm(past, NOW, { window: false })).toEqual({});
  });

  it('wants the end after the start and an https link for an online event', () => {
    expect(
      validateAddForm(filled({ endDate: '2027-03-20', endTime: '09:00' }), NOW).endDate,
    ).toBeTruthy();
    expect(validateAddForm(filled({ online: true, url: 'http://insecure.example' }), NOW).url).toBe(
      'validation.invalidUrl',
    );
    expect(
      validateAddForm(filled({ online: true, url: 'https://meet.example/room' }), NOW),
    ).toEqual({});
  });
});

describe('toAddInput', () => {
  it('is a chapter event of the own chapter with nothing else set', () => {
    const input = toAddInput(
      filled({
        capacityMode: 'limit',
        capacity: '5',
        obligatoryDay: 'comfort',
        deadlineDate: '2027-03-19',
        deadlineTime: '10:00',
      }),
      'ch-1',
    );
    expect(input).toMatchObject({
      scope: 'chapter',
      chapterId: 'ch-1',
      capacity: null,
      registrationDeadline: null,
      participantVisibility: 'organizers',
      obligatoryDay: null,
    });
    expect(input.translations.bg?.title).toBe('Разходка');
    expect(input.translations.en).toBeUndefined();
  });
});

describe('addErrorMessageKey', () => {
  it('turns the shared hourly rate limit into the events text', () => {
    expect(addErrorMessageKey(new ConflictError('accounts.errors.rateLimited'))).toEqual({
      key: 'eventsOpen.errors.hourLimit',
      params: { count: 5 },
    });
  });

  it('leaves every other error to the shared mapping', () => {
    expect(addErrorMessageKey(new ConflictError('eventsOpenDb.errors.dailyLimit')).key).toBe(
      'eventsOpenDb.errors.dailyLimit',
    );
    expect(addErrorMessageKey(new ValidationError({}, 'eventsOpenDb.errors.dateWindow')).key).toBe(
      'eventsOpenDb.errors.dateWindow',
    );
  });
});

describe('nestErrors', () => {
  it('nests dotted paths for a form resolver', () => {
    expect(nestErrors({ 'translations.bg.title': 'validation.required' })).toEqual({
      translations: { bg: { title: { type: 'validation', message: 'validation.required' } } },
    });
  });
});
