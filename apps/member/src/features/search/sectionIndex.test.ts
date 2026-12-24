import { describe, expect, it } from 'vitest';

import { findSections, sectionCandidates, type FixedT, type SectionEntry } from './sectionIndex';
import { closestMatch } from './textMatch';

const EN: Record<string, string> = {
  'nav.events': 'Events',
  'nav.resources': 'Resources',
  'nav.chapter': 'My Chapter',
  'nav.administration': 'Administration',
  'nav.admin.chapters': 'Chapters',
};
const BG: Record<string, string> = {
  'nav.events': 'Събития',
  'nav.resources': 'Ресурси',
  'nav.chapter': 'Моята обител',
  'nav.administration': 'Администрация',
  'nav.admin.chapters': 'Обители',
};
const en: FixedT = (key) => EN[key] ?? key;
const bg: FixedT = (key) => BG[key] ?? key;

const sections: SectionEntry[] = [
  { id: 'events', path: '/events', labelKey: 'nav.events', keywords: 'календар calendar' },
  {
    id: 'resources',
    path: '/resources',
    labelKey: 'nav.resources',
    keywords: 'библиотека документи documents',
  },
  { id: 'chapter', path: '/chapter', labelKey: 'nav.chapter', keywords: 'обител chapter chapters' },
  {
    id: 'adminChapters',
    path: '/admin/chapters',
    labelKey: 'nav.admin.chapters',
    parentKey: 'nav.administration',
    keywords: 'обители chapters',
  },
];

const ids = (query: string) => findSections(query, sections, en, bg).map((s) => s.id);

describe('findSections', () => {
  it('finds sections by name, synonym and either script', () => {
    expect(ids('events')).toEqual(['events']);
    expect(ids('sabitiya')).toEqual(['events']);
    expect(ids('calendar')).toEqual(['events']);
    expect(ids('документи')).toEqual(['resources']);
    expect(ids('biblioteka')).toEqual(['resources']);
  });

  it('puts a top-level section before an administration tab', () => {
    expect(ids('obitel')).toEqual(['chapter', 'adminChapters']);
    expect(ids('chapters')).toEqual(['chapter', 'adminChapters']);
  });

  it('finds an administration tab through its parent name', () => {
    expect(ids('administration')).toEqual(['adminChapters']);
  });

  it('finds nothing for unrelated text', () => {
    expect(ids('quokka')).toEqual([]);
  });
});

describe('sectionCandidates', () => {
  it('offers the reader-language name and suggests it for a typo', () => {
    const pool = sectionCandidates(sections, bg, en, bg);
    expect(closestMatch('resursi', pool)?.label).toBe('Ресурси');
    expect(closestMatch('evnts', pool)?.label).toBe('Събития');
  });
});
