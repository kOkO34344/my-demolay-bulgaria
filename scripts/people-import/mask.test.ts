import { describe, expect, it } from 'vitest';

import { columnLetters, maskCell } from './mask.ts';

describe('mask', () => {
  it('keeps at most three characters and the length', () => {
    expect(maskCell('Secret value')).toBe('Sec…(12)');
    expect(maskCell(' ab ')).toBe('ab…(2)');
    expect(maskCell('')).toBe('…(0)');
  });

  it('names spreadsheet columns', () => {
    expect([0, 25, 26, 27, 701, 702].map(columnLetters)).toEqual([
      'A',
      'Z',
      'AA',
      'AB',
      'ZZ',
      'AAA',
    ]);
  });
});
