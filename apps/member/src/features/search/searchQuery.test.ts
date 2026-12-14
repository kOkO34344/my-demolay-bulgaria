import { describe, expect, it } from 'vitest';

import {
  cleanQuery,
  MAX_QUERY_LENGTH,
  MIN_QUERY_LENGTH,
  normalizeQuery,
  RESULTS_PER_GROUP,
} from './searchQuery';

describe('searchQuery', () => {
  it('trims and collapses whitespace', () => {
    expect(cleanQuery('  Sveta \t  Sofia\n')).toBe('Sveta Sofia');
    expect(normalizeQuery('  принцип  ')).toBe('принцип');
  });

  it('needs at least two characters', () => {
    expect(MIN_QUERY_LENGTH).toBe(2);
    expect(normalizeQuery('a')).toBeNull();
    expect(normalizeQuery('  a  ')).toBeNull();
    expect(normalizeQuery('')).toBeNull();
    expect(normalizeQuery(null)).toBeNull();
    expect(normalizeQuery('ab')).toBe('ab');
  });

  it('cuts at 100 characters', () => {
    const long = 'x'.repeat(250);
    expect(normalizeQuery(long)).toHaveLength(MAX_QUERY_LENGTH);
  });

  it('shows five results per group', () => {
    expect(RESULTS_PER_GROUP).toBe(5);
  });
});
