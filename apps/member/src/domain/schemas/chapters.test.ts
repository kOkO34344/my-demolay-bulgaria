import { describe, expect, it } from 'vitest';

import { chapterInputSchema } from './chapters';

const valid = {
  slug: 'saint-anastasia',
  name: { en: 'Saint Anastasia', bg: 'Света Анастасия' },
  city: { en: 'Plovdiv', bg: 'Пловдив' },
  description: { en: '', bg: '' },
  foundedAt: null,
  meeting: {
    schedule: { en: 'Every Friday', bg: 'Всеки петък' },
    venue: { en: 'Hall', bg: 'Зала' },
    address: { en: '', bg: '' },
    notes: null,
  },
  status: 'active',
  imageUrl: null,
};

describe('chapterInputSchema', () => {
  it('accepts an empty description and defaults it when missing', () => {
    expect(chapterInputSchema.safeParse(valid).success).toBe(true);
    const { description: _omitted, ...rest } = valid;
    void _omitted;
    const parsed = chapterInputSchema.parse(rest);
    expect(parsed.description).toEqual({ en: '', bg: '' });
  });

  it('rejects a description longer than 2000 characters per language', () => {
    const long = { en: 'x'.repeat(2001), bg: '' };
    expect(chapterInputSchema.safeParse({ ...valid, description: long }).success).toBe(false);
    const ok = { en: 'x'.repeat(2000), bg: 'y'.repeat(2000) };
    expect(chapterInputSchema.safeParse({ ...valid, description: ok }).success).toBe(true);
  });

  it('requires the meeting schedule and venue in both languages', () => {
    const noBgSchedule = {
      ...valid,
      meeting: { ...valid.meeting, schedule: { en: 'Every Friday', bg: '' } },
    };
    expect(chapterInputSchema.safeParse(noBgSchedule).success).toBe(false);
    const noEnVenue = {
      ...valid,
      meeting: { ...valid.meeting, venue: { en: ' ', bg: 'Зала' } },
    };
    expect(chapterInputSchema.safeParse(noEnVenue).success).toBe(false);
  });

  it('checks the slug pattern', () => {
    for (const slug of ['Bad Slug', 'under_score', '-lead', 'trail-', 'double--hyphen']) {
      expect(chapterInputSchema.safeParse({ ...valid, slug }).success).toBe(false);
    }
    expect(chapterInputSchema.safeParse({ ...valid, slug: 'a1-b2' }).success).toBe(true);
  });
});
