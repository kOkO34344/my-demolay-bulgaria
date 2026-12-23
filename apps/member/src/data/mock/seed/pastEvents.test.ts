import { describe, expect, it } from 'vitest';

import { toSofiaMonthKey } from '@/i18n/public';

import { placeholderPhoto, seedPastEvents } from './pastEvents';

describe('fictional past events', () => {
  const events = seedPastEvents();

  it('has about ten published events from 2021 to 2026, national and chapter', () => {
    expect(events).toHaveLength(10);
    expect(new Set(events.map((e) => e.id)).size).toBe(10);
    expect(events.every((e) => e.status === 'published')).toBe(true);
    const years = events.map((e) => Number(toSofiaMonthKey(e.startsAt).slice(0, 4)));
    expect(Math.min(...years)).toBe(2021);
    expect(Math.max(...years)).toBe(2026);
    expect(events.some((e) => e.scope === 'national')).toBe(true);
    expect(events.some((e) => e.scope === 'chapter')).toBe(true);
  });

  it('is entirely in the past of the demo clock, with valid ranges', () => {
    for (const e of events) {
      expect(Date.parse(e.endsAt)).toBeGreaterThan(Date.parse(e.startsAt));
      expect(Date.parse(e.endsAt)).toBeLessThan(Date.parse('2026-12-31T00:00:00Z'));
    }
  });

  it('marks exactly two events with month precision and gives several events 3 to 6 photos', () => {
    expect(events.filter((e) => e.datePrecision === 'month')).toHaveLength(2);
    expect(
      events.filter((e) => e.photos.length >= 3 && e.photos.length <= 6).length,
    ).toBeGreaterThanOrEqual(5);
    expect(events.some((e) => e.photos.length === 0)).toBe(true);
    for (const e of events) {
      expect(e.photoCount).toBe(e.photos.length);
      expect(e.photos.map((p) => p.position)).toEqual(e.photos.map((_, i) => i + 1));
    }
  });

  it('writes both languages and uses generated images only', () => {
    for (const e of events) {
      expect(e.translations.en?.title).toBeTruthy();
      expect(e.translations.bg?.title).toBeTruthy();
      for (const p of e.photos) expect(p.url.startsWith('data:image/svg+xml')).toBe(true);
    }
    expect(placeholderPhoto(0, 'A')).not.toBe(placeholderPhoto(1, 'A'));
  });
});
