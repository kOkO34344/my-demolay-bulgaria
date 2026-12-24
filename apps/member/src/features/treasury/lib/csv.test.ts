import { describe, expect, it } from 'vitest';

import { duesCsv } from './csv';

describe('duesCsv', () => {
  it('writes a header from the column names and neutralises formula cells', () => {
    const csv = duesCsv([
      { name: '=HYPERLINK("x")', balanceCents: 800, note: null },
      { name: '+359', balanceCents: -100, note: '@home' },
    ]);
    expect(csv.split('\r\n')).toEqual([
      'name,balanceCents,note',
      `"'=HYPERLINK(""x"")",800,`,
      "'+359,'-100,'@home",
    ]);
  });

  it('is empty for no rows', () => {
    expect(duesCsv([])).toBe('');
  });
});
