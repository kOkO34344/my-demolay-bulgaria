import { describe, expect, it } from 'vitest';

import type { Chapter } from '@/domain';
import { chapterToInput } from '@/features/admin/chapters/chapterForm';

import {
  answeredFields,
  applyAnswerToChapter,
  checkQuestionnaireInput,
  emptyQuestionnaireInput,
  prefillQuestionnaire,
  scheduleText,
} from './chapterQuestionnaire';

const OPTIONS = { eventIds: ['e-1', 'e-2'], thisYear: 2026 };

const chapter: Chapter = {
  id: 'ch-x',
  slug: 'demo',
  name: { en: 'Demo chapter', bg: 'Демо обител' },
  city: { en: 'Demo city', bg: 'Демо град' },
  description: { en: 'English text', bg: '' },
  foundedAt: '2010-05-04',
  meeting: {
    schedule: { en: 'Monthly', bg: 'Месечно' },
    venue: { en: 'Old hall', bg: 'Стара зала' },
    address: { en: '', bg: '' },
    notes: null,
  },
  status: 'active',
  isFictional: true,
  imageUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('checkQuestionnaireInput', () => {
  it('accepts an empty form: every question is optional', () => {
    const { value, errors } = checkQuestionnaireInput(emptyQuestionnaireInput(), OPTIONS);
    expect(errors).toEqual({});
    expect(value).toEqual(emptyQuestionnaireInput());
  });

  it('trims texts, drops empty rows and repeats of an event id', () => {
    const { value, errors } = checkQuestionnaireInput(
      {
        ...emptyQuestionnaireInput(),
        meetingPlace: '  Hall  ',
        generalNote: '   ',
        plannedEvents: [
          { date: null, title: '  ', place: null },
          { date: '2026-09-01', title: ' Camp ', place: '' },
        ],
        wrongEventIds: ['e-1', 'e-1'],
      },
      OPTIONS,
    );
    expect(errors).toEqual({});
    expect(value.meetingPlace).toBe('Hall');
    expect(value.generalNote).toBeNull();
    expect(value.plannedEvents).toEqual([{ date: '2026-09-01', title: 'Camp', place: null }]);
    expect(value.wrongEventIds).toEqual(['e-1']);
  });

  it('reports i18n keys for each problem', () => {
    const { errors } = checkQuestionnaireInput(
      {
        ...emptyQuestionnaireInput(),
        meetingPlace: 'x'.repeat(201),
        meetingTime: '25:00',
        contactEmail: 'nope',
        foundedYear: 1800,
        plannedEvents: [{ date: '2026-02-31', title: 'Camp', place: null }],
        wrongEventIds: ['e-9'],
      },
      OPTIONS,
    );
    expect(errors).toEqual({
      meetingPlace: 'validation.tooLong|{"count":200}',
      meetingTime: 'validation.invalidFormat',
      contactEmail: 'validation.invalidEmail',
      foundedYear: 'validation.invalid',
      plannedEvents: 'validation.invalidDate',
      wrongEventIds: 'validation.invalid',
    });
  });

  it('needs a title in a planned row and at most ten rows', () => {
    expect(
      checkQuestionnaireInput(
        { ...emptyQuestionnaireInput(), plannedEvents: [{ date: null, title: '', place: 'Hall' }] },
        OPTIONS,
      ).errors.plannedEvents,
    ).toBe('validation.required');
    const many = Array.from({ length: 11 }, (_, i) => ({
      date: null,
      title: `E${i}`,
      place: null,
    }));
    expect(
      checkQuestionnaireInput({ ...emptyQuestionnaireInput(), plannedEvents: many }, OPTIONS).errors
        .plannedEvents,
    ).toBe('validation.invalid');
  });
});

describe('answeredFields', () => {
  it('names only the answered questions, never the text', () => {
    expect(
      answeredFields({ ...emptyQuestionnaireInput(), meetingPlace: 'Hall', mayContact: false }),
    ).toEqual(['mayContact', 'meetingPlace']);
  });
});

describe('prefillQuestionnaire', () => {
  const known = {
    venue: { en: 'Hall', bg: 'Зала' },
    address: null,
    description: { en: 'About', bg: '' },
    foundedYear: 2010,
  };
  it("fills from what the app knows, in the reader's language with a fallback", () => {
    const form = prefillQuestionnaire(null, known, 'bg');
    expect(form.meetingPlace).toBe('Зала');
    expect(form.description).toBe('About');
    expect(form.foundedYear).toBe(2010);
    expect(form.meetingAddress).toBeNull();
  });
});

describe('applyAnswerToChapter', () => {
  const answers = {
    meetingDay: 'tuesday' as const,
    meetingTime: '18:30',
    meetingPlace: 'Нова зала',
    meetingAddress: 'ул. Измислена 1',
    description: 'Ново описание',
    foundedYear: 2012,
  };

  it('writes the schedule in both languages', () => {
    expect(scheduleText('wednesday', '19:00')).toEqual({
      bg: 'Всяка сряда, 19:00 ч.',
      en: 'Every Wednesday, 19:00',
    });
    const input = applyAnswerToChapter(chapter, 'schedule', answers, chapterToInput);
    expect(input?.meeting.schedule).toEqual({
      bg: 'Всеки вторник, 18:30 ч.',
      en: 'Every Tuesday, 18:30',
    });
    expect(input?.meeting.venue).toEqual(chapter.meeting?.venue);
  });

  it('writes a place and an address to both languages, prose to Bulgarian first', () => {
    expect(applyAnswerToChapter(chapter, 'venue', answers, chapterToInput)?.meeting.venue).toEqual({
      bg: 'Нова зала',
      en: 'Нова зала',
    });
    expect(
      applyAnswerToChapter(chapter, 'address', answers, chapterToInput)?.meeting.address,
    ).toEqual({
      bg: 'ул. Измислена 1',
      en: 'ул. Измислена 1',
    });
    expect(
      applyAnswerToChapter(chapter, 'description', answers, chapterToInput)?.description,
    ).toEqual({
      bg: 'Ново описание',
      en: 'English text',
    });
  });

  it('writes the founding year as 1 January and keeps everything else', () => {
    const input = applyAnswerToChapter(chapter, 'foundedYear', answers, chapterToInput);
    expect(input?.foundedAt).toBe('2012-01-01');
    expect(input?.slug).toBe('demo');
    expect(input?.name).toEqual(chapter.name);
  });

  it('does nothing when the person did not answer that question', () => {
    expect(
      applyAnswerToChapter(chapter, 'venue', { ...answers, meetingPlace: null }, chapterToInput),
    ).toBeNull();
  });
});
