import { describe, expect, it } from 'vitest';

import { seedChapters } from './chapters';
import { seedPersonRegistry } from './personRegistry';

const ctx = { now: new Date('2026-06-15T09:00:00Z') };

describe('person registry seed', () => {
  const seed = seedPersonRegistry(ctx, {});

  it('holds about thirty people with unique ids and keys', () => {
    expect(seed.people.length).toBeGreaterThanOrEqual(25);
    expect(new Set(seed.people.map((p) => p.id)).size).toBe(seed.people.length);
    expect(new Set(seed.people.map((p) => p.importKey)).size).toBe(seed.people.length);
  });

  it('is fictional only', () => {
    for (const p of seed.people) {
      if (p.demId) {
        const n = Number(p.demId);
        expect(n).toBeGreaterThanOrEqual(990001);
        expect(n).toBeLessThanOrEqual(990999);
      }
      if (p.email) expect(p.email.endsWith('@example.test')).toBe(true);
      if (p.phone) expect(p.phone.startsWith('+359 000 000')).toBe(true);
    }
  });

  it('points every person at a seeded chapter, including the hidden kinds', () => {
    const chapters = seedChapters(ctx);
    const ids = new Set(chapters.map((c) => c.id));
    for (const p of seed.people) expect(ids.has(p.chapterId)).toBe(true);
    const kinds = new Set(chapters.map((c) => c.kind));
    expect(kinds.has('at_large')).toBe(true);
    expect(kinds.has('national_staff')).toBe(true);
    expect(chapters.filter((c) => c.kind === 'chapter')).toHaveLength(5);
  });

  it('shows the demonstrable states', () => {
    expect(seed.people.some((p) => !p.email)).toBe(true);
    expect(seed.people.some((p) => !p.birthDate)).toBe(true);
    expect(seed.restricted.length).toBeGreaterThan(0);
    expect(seed.waves.map((w) => w.wave).sort()).toEqual([1, 2, 3]);
  });

  it('is a pure function of the seed time', () => {
    expect(seedPersonRegistry(ctx, {})).toEqual(seed);
  });
});
