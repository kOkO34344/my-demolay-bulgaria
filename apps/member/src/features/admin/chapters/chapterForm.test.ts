import { describe, expect, it } from 'vitest';

import { db } from '@/data/store';
import type { Chapter } from '@/domain';

import {
  changedFields,
  chapterToForm,
  chapterToInput,
  emptyChapterForm,
  suggestSlug,
  toChapterInput,
} from './chapterForm';

import '@/data/mock/testing';

const sample: Chapter = {
  id: 'ch-9',
  slug: 'sample',
  name: { en: 'Sample', bg: 'Пример' },
  city: { en: 'Sofia', bg: 'София' },
  description: { en: 'A', bg: 'Б' },
  foundedAt: '2001-02-03',
  meeting: {
    schedule: { en: 'Fridays', bg: 'Петъци' },
    venue: { en: 'Hall', bg: 'Зала' },
    address: { en: '', bg: '' },
    notes: null,
  },
  status: 'active',
  isFictional: false,
  imageUrl: '/img/chapter.jpg',
  createdAt: '2020-01-01T00:00:00.000Z',
  updatedAt: '2020-01-01T00:00:00.000Z',
};

describe('suggestSlug', () => {
  it('lowercases and hyphenates the English name', () => {
    expect(suggestSlug('Saint Anastasia')).toBe('saint-anastasia');
    expect(suggestSlug('  Café -- “Nord” 2! ')).toBe('cafe-nord-2');
    expect(suggestSlug('Обител')).toBe('');
  });

  it('keeps at most 60 characters and never ends with a hyphen', () => {
    const slug = suggestSlug(`${'a'.repeat(59)} b`);
    expect(slug.length).toBeLessThanOrEqual(60);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('chapter form mapping', () => {
  it('round-trips a chapter and carries the image through unchanged', () => {
    const input = chapterToInput(sample);
    expect(input).toEqual({
      slug: sample.slug,
      name: sample.name,
      city: sample.city,
      description: sample.description,
      foundedAt: sample.foundedAt,
      meeting: sample.meeting,
      status: sample.status,
      imageUrl: '/img/chapter.jpg',
    });
    expect(changedFields(input, toChapterInput(chapterToForm(sample)))).toEqual([]);
  });

  it('round-trips every seeded chapter', () => {
    for (const chapter of db.list('chapters').filter((ch) => ch.kind === 'chapter')) {
      const back = toChapterInput(chapterToForm(chapter));
      expect(back.imageUrl).toBe(chapter.imageUrl);
      expect(back.meeting.schedule).toEqual(chapter.meeting?.schedule);
    }
  });

  it('starts empty and active, with no founded date and no image', () => {
    const input = toChapterInput(emptyChapterForm());
    expect(input).toMatchObject({ status: 'active', foundedAt: null, imageUrl: null });
    expect(input.meeting.notes).toBeNull();
  });

  it('lists the changed fields', () => {
    const before = chapterToInput(sample);
    const form = chapterToForm(sample);
    form.meeting.schedule.en = 'Saturdays';
    form.status = 'inactive';
    expect(changedFields(before, toChapterInput(form))).toEqual(['meeting', 'status']);
  });
});
