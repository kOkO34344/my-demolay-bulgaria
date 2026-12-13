import { describe, expect, it } from 'vitest';

import { buildSeedState } from '@/data/mock/seed';
import { SEED_IDS } from '@/data/mock/seed/ids';

import personasRaw from '../../../../supabase/fixtures/personas.json?raw';

/**
 * Fixture parity: the database personas (supabase/fixtures/personas.json) that exist in the mock
 * seed (`inMock`) agree with it on member type, chapter and status; `x-` personas never clash with a
 * mock id. Every fixture is fictional.
 */
interface Persona {
  key: string;
  inMock: boolean;
  memberType: string;
  chapter: string;
  status: string;
}

const personas = (JSON.parse(personasRaw) as { personas: Persona[] }).personas;
const seed = buildSeedState(new Date('2026-06-01T00:00:00.000Z'));

describe('fixtures parity (database personas and the mock seed)', () => {
  const inMock = personas.filter((p) => p.inMock);

  it('has persona keys that are unique', () => {
    expect(new Set(personas.map((p) => p.key)).size).toBe(personas.length);
  });

  it('agrees with the mock on member type, chapter and status for inMock rows', () => {
    expect(inMock.length).toBeGreaterThan(20);
    for (const persona of inMock) {
      const member = seed.collections.members[persona.key];
      const user = seed.collections.users[persona.key];
      expect(member, `${persona.key} exists in the mock`).toBeDefined();
      expect(member?.memberType, `${persona.key} member type`).toBe(persona.memberType);
      expect(member?.chapterId, `${persona.key} chapter`).toBe(persona.chapter);
      expect(user?.status, `${persona.key} status`).toBe(persona.status);
    }
  });

  it('does not let an x- persona clash with a mock id', () => {
    for (const persona of personas.filter((p) => !p.inMock)) {
      expect(persona.key.startsWith('x-'), persona.key).toBe(true);
      expect(seed.collections.members[persona.key], persona.key).toBeUndefined();
      expect(seed.collections.users[persona.key], persona.key).toBeUndefined();
    }
  });

  it('uses the mock chapter ids', () => {
    const chapters = new Set<string>(Object.values(SEED_IDS.chapters));
    for (const persona of personas) expect(chapters.has(persona.chapter), persona.key).toBe(true);
  });
});
