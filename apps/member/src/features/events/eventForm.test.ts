import { describe, expect, it } from 'vitest';

import type { EventView } from '@/domain';
import { sofiaWallTimeToIso } from '@/i18n/format';

import {
  NATIONAL_TARGET,
  defaultScope,
  emptyEventForm,
  eventToForm,
  materialChange,
  toEventInput,
  validateEventForm,
  type EventFormValues,
} from './eventForm';

function filled(overrides: Partial<EventFormValues> = {}): EventFormValues {
  const base = emptyEventForm('ch-1');
  return {
    ...base,
    translations: {
      en: { title: 'Spring hike', summary: 'A walk.', description: 'Bring water.' },
      bg: { title: 'Пролетен поход', summary: 'Разходка.', description: 'Носете вода.' },
    },
    startDate: '2027-04-10',
    startTime: '09:00',
    endDate: '2027-04-10',
    endTime: '12:00',
    locationName: { en: 'Vitosha', bg: 'Витоша' },
    ...overrides,
  };
}

/** A minimal event that round-trips through the form. */
function viewOf(values: EventFormValues): EventView {
  const input = toEventInput(values);
  return {
    ...input,
    id: 'ev-x',
    status: 'draft',
    organizerId: 'u',
    obligatoryDay: input.obligatoryDay ?? null,
    translationStatus: { en: 'reviewed', bg: 'reviewed' },
    notes: [],
    cancelledReason: null,
    cancelledAt: null,
    publishedAt: null,
    imageUrl: null,
    datePrecision: 'exact',
    photos: [],
    photoCount: 0,
    createdBy: 'u',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    needsDetails: false,
    revision: 1,
    addedByMember: false,
    organizer: { id: 'u', displayName: { en: 'U', bg: 'У' }, avatarUrl: null },
    chapterName: null,
    myRsvp: null,
    totals: { going: 0, maybe: 0, notGoing: 0, capacity: null, spotsLeft: null, isFull: false },
  };
}

describe('toEventInput and eventToForm (Sofia wall time)', () => {
  it.each([
    ['2027-03-28', '02:30'], // before the spring change (03:00 becomes 04:00)
    ['2027-03-28', '04:30'], // after it
    ['2027-10-31', '02:30'], // before the autumn change (04:00 becomes 03:00)
    ['2027-10-31', '05:30'], // after it
    ['2027-07-15', '18:45'],
    ['2027-01-15', '18:45'],
  ])('round-trips %s %s through the stored instant', (date, time) => {
    const values = filled({ startDate: date, startTime: time, endDate: date, endTime: '23:00' });
    const input = toEventInput(values);
    expect(input.startsAt).toBe(sofiaWallTimeToIso(date, time));
    const back = eventToForm(viewOf(values));
    expect([back.startDate, back.startTime]).toEqual([date, time]);
  });

  it('keeps a nonexistent wall time on the same side of the spring change', () => {
    // 03:30 on 2027-03-28 does not exist in Sofia; the stored instant is a valid one that shows back as 04:30.
    const back = eventToForm(
      viewOf(
        filled({
          startDate: '2027-03-28',
          startTime: '03:30',
          endDate: '2027-03-28',
          endTime: '08:00',
        }),
      ),
    );
    expect(back.startTime).toBe('04:30');
  });

  it('drops an empty language and keeps the other', () => {
    const values = filled({
      translations: {
        en: { title: 'Only English', summary: '', description: '' },
        bg: { title: '', summary: '', description: '' },
      },
    });
    const input = toEventInput(values);
    expect(Object.keys(input.translations)).toEqual(['en']);
  });

  it('turns the scope, capacity, deadline, tag and link into input', () => {
    const national = toEventInput(filled({ target: NATIONAL_TARGET }));
    expect(national).toMatchObject({ scope: 'national', chapterId: null });
    const chapter = toEventInput(
      filled({
        capacityMode: 'limit',
        capacity: '20',
        deadlineDate: '2027-04-09',
        deadlineTime: '18:00',
        obligatoryDay: 'educational',
        online: true,
        url: ' https://meet.example.org/a ',
      }),
    );
    expect(chapter).toMatchObject({
      scope: 'chapter',
      chapterId: 'ch-1',
      capacity: 20,
      obligatoryDay: 'educational',
      location: { online: true, url: 'https://meet.example.org/a' },
    });
    expect(chapter.registrationDeadline).toBe(sofiaWallTimeToIso('2027-04-09', '18:00'));
    const noLimit = toEventInput(
      filled({ capacityMode: 'none', capacity: '99', online: false, url: 'https://x.test' }),
    );
    expect(noLimit.capacity).toBeNull();
    expect(noLimit.location.url).toBeNull();
    expect(noLimit.obligatoryDay).toBeNull();
  });

  it('a new event shows the replies to all members by default', () => {
    expect(emptyEventForm('ch-1').participantVisibility).toBe('members');
  });
});

describe('materialChange', () => {
  const base = toEventInput(filled());
  it('is false for text, capacity, visibility and tag changes', () => {
    expect(
      materialChange(base, {
        ...base,
        capacity: 10,
        participantVisibility: 'organizers',
        obligatoryDay: 'parents',
        translations: { en: { title: 'Other', summary: '', description: '' } },
      }),
    ).toBe(false);
  });

  it.each([
    ['start', { startsAt: '2027-04-10T07:00:00.000Z' }],
    ['end', { endsAt: '2027-04-10T11:00:00.000Z' }],
    ['deadline', { registrationDeadline: '2027-04-09T07:00:00.000Z' }],
    ['scope', { scope: 'national' as const }],
    ['chapter', { chapterId: 'ch-2' }],
  ])('is true when the %s changes', (_name, change) => {
    expect(materialChange(base, { ...base, ...change })).toBe(true);
  });

  it.each([
    ['name', { name: { en: 'Elsewhere', bg: 'Другаде' } }],
    ['address', { address: { en: 'Street 1', bg: 'Улица 1' } }],
    ['online', { online: true }],
    ['url', { url: 'https://meet.example.org/z' }],
  ])('is true when the location %s changes', (_name, change) => {
    expect(materialChange(base, { ...base, location: { ...base.location, ...change } })).toBe(true);
  });
});

describe('defaultScope', () => {
  it('prefers the member chapter, then the first allowed chapter, then national', () => {
    expect(
      defaultScope({ national: true, chapterIds: ['ch-2', 'ch-1'], multiChapter: true }, 'ch-1'),
    ).toBe('ch-1');
    expect(
      defaultScope({ national: true, chapterIds: ['ch-2', 'ch-1'], multiChapter: true }, 'ch-9'),
    ).toBe('ch-2');
    expect(defaultScope({ national: true, chapterIds: [], multiChapter: false })).toBe(
      NATIONAL_TARGET,
    );
  });
});

describe('validateEventForm', () => {
  it('lets a draft with one title through and names missing dates', () => {
    const draft = filled({
      translations: {
        en: { title: 'Only English', summary: '', description: '' },
        bg: { title: '', summary: '', description: '' },
      },
      locationName: { en: '', bg: '' },
    });
    expect(validateEventForm(draft, false)).toEqual({});
    expect(validateEventForm(emptyEventForm('ch-1'), false)).toMatchObject({
      startDate: 'validation.required',
      endTime: 'validation.required',
    });
  });

  it('puts schema errors on the form fields', () => {
    expect(
      validateEventForm(
        filled({ endDate: '2027-04-09', deadlineDate: '2027-04-11', deadlineTime: '10:00' }),
        false,
      ),
    ).toMatchObject({
      endDate: 'validation.endBeforeStart',
      deadlineDate: 'messages.validation.deadlineAfterStart',
    });
    expect(
      validateEventForm(
        filled({
          online: true,
          url: 'http://insecure.test',
          capacityMode: 'limit',
          capacity: '',
        }),
        false,
      ),
    ).toMatchObject({ url: 'validation.invalidUrl', capacity: 'validation.invalidNumber' });
  });

  it('the ready check asks for both languages and a place unless online', () => {
    const half = filled({
      translations: {
        en: { title: 'Only English', summary: 'S', description: 'D' },
        bg: { title: '', summary: '', description: '' },
      },
      locationName: { en: 'Hall', bg: '' },
    });
    const errors = validateEventForm(half, true);
    expect(errors['translations.bg.title']).toBeDefined();
    expect(errors['locationName.bg']).toBe('validation.required');
    expect(validateEventForm(filled(), true)).toEqual({});
    expect(
      validateEventForm(
        filled({ online: true, url: 'https://a.test', locationName: { en: '', bg: '' } }),
        true,
      ),
    ).toEqual({});
  });
});
