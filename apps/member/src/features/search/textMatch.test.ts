import { describe, expect, it } from 'vitest';

import {
  closestMatch,
  counterpartQuery,
  cyrillicToLatin,
  editDistance,
  latinToCyrillic,
  matchesText,
  matchesWordStart,
  skeleton,
} from './textMatch';

describe('transliteration', () => {
  it('turns Cyrillic into the streamlined Latin', () => {
    expect(cyrillicToLatin('Варна')).toBe('varna');
    expect(cyrillicToLatin('Жълтица, чаша, шише, щука')).toBe('zhaltitsa, chasha, shishe, shtuka');
    expect(cyrillicToLatin('юнак яде')).toBe('yunak yade');
  });

  it('turns Latin into Cyrillic, longest digraph first', () => {
    expect(latinToCyrillic('Varna')).toBe('варна');
    expect(latinToCyrillic('shtuka zhaba')).toBe('щука жаба');
  });

  it('offers the other-script spelling of a query, or none', () => {
    expect(counterpartQuery('varna')).toBe('варна');
    expect(counterpartQuery('Варна')).toBe('varna');
    expect(counterpartQuery('2026')).toBeNull();
  });
});

describe('matching across scripts', () => {
  it.each([
    ['varna', 'Варна'],
    ['Варна', 'Varna'],
    ['sabitiya', 'Събития'],
    ['събития', 'Events and sabitiya'],
    ['obitel', 'Моята обител'],
    ['ritual', 'Ритуал'],
    ['sabitia', 'Събития'],
    ['sabitiya', 'събития'],
    ['sht', 'Щука'],
  ])('%s finds %s', (query, text) => {
    expect(matchesText(query, text)).toBe(true);
  });

  it('needs every word of the query', () => {
    expect(matchesText('rabotna sreshta', 'Работна среща: говорене пред публика')).toBe(true);
    expect(matchesText('rabotna bowling', 'Работна среща: говорене пред публика')).toBe(false);
  });

  it('matches nothing for an empty query and ignores accents and case', () => {
    expect(matchesText('   ', 'Варна')).toBe(false);
    expect(matchesText('CAFE', 'Café')).toBe(true);
  });

  it('matches word starts only for names and keywords', () => {
    expect(matchesWordStart('obit', 'моята обител')).toBe(true);
    expect(matchesWordStart('bitel', 'моята обител')).toBe(false);
  });

  it('folds look-alike spellings', () => {
    expect(skeleton('Събития')).toBe(skeleton('sabitiya'));
    expect(skeleton('Жълт')).toBe(skeleton('jalt'));
  });
});

describe('typo tolerance', () => {
  it('counts insertions, deletions, substitutions and swaps', () => {
    expect(editDistance('events', 'evnets')).toBe(1);
    expect(editDistance('events', 'event')).toBe(1);
    expect(editDistance('events', 'evants')).toBe(1);
    expect(editDistance('abc', 'xyz')).toBe(3);
  });

  const pool = [
    { label: 'Events', alternates: ['Събития'], value: 'events' },
    { label: 'Resources', alternates: ['Ресурси'], value: 'resources' },
    { label: 'Моята обител', alternates: ['My Chapter'], value: 'chapter' },
  ];

  it('finds the closest name for a typo, in either script', () => {
    expect(closestMatch('evnets', pool)?.value).toBe('events');
    expect(closestMatch('resourses', pool)?.value).toBe('resources');
    expect(closestMatch('sabitya', pool)?.value).toBe('events');
    expect(closestMatch('obitell', pool)?.value).toBe('chapter');
  });

  it('suggests nothing for short or unrelated input', () => {
    expect(closestMatch('ev', pool)).toBeNull();
    expect(closestMatch('quokka', pool)).toBeNull();
  });
});
