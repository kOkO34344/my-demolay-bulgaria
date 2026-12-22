import { describe, expect, it } from 'vitest';

import {
  CORE_FIELDS,
  ESCRIBE_COLUMNS,
  RESTRICTED_FIELDS,
  REQUIRED_HEADERS,
  columnsForField,
  normalizeHeader,
  resolveHeader,
} from './personColumns';

describe('the eScribe header table', () => {
  it('has the owner\'s 73 headers, each once, in order', () => {
    expect(ESCRIBE_COLUMNS).toHaveLength(73);
    const normalized = ESCRIBE_COLUMNS.map((c) => normalizeHeader(c.header));
    expect(new Set(normalized).size).toBe(73);
    expect(ESCRIBE_COLUMNS[0]?.header).toBe('DeMolay ID');
    expect(ESCRIBE_COLUMNS[72]?.header).toBe('Children');
  });

  it('gives every column a target, and every non-extra column a known field', () => {
    for (const column of ESCRIBE_COLUMNS) {
      expect(['core', 'restricted', 'extra']).toContain(column.target);
      if (column.target === 'core') expect(CORE_FIELDS).toContain(column.field);
      if (column.target === 'restricted') expect(RESTRICTED_FIELDS).toContain(column.field);
      if (column.target === 'extra') expect(column.field).toBeNull();
    }
  });

  it('maps a field once, except the three degree dates', () => {
    for (const field of [...CORE_FIELDS, ...RESTRICTED_FIELDS]) {
      const count = columnsForField(field).length;
      expect(count, field).toBe(field === 'degreeDates' ? 3 : 1);
    }
  });

  it('makes the contact columns core and the family and special-category columns restricted', () => {
    expect(resolveHeader('Preferred Email')?.target).toBe('core');
    expect(resolveHeader('Birth Date')?.target).toBe('core');
    expect(resolveHeader('Master Mason')?.target).toBe('restricted');
    expect(resolveHeader('Parent/guardian 1 Name')?.target).toBe('restricted');
    expect(resolveHeader('Parent/guardian 1 Email')?.target).toBe('extra');
    expect(resolveHeader('Dual Chapter')?.target).toBe('extra');
  });

  it('requires the DeMolay ID and the last name', () => {
    expect(REQUIRED_HEADERS).toEqual(['DeMolay ID', 'Last Name']);
  });
});

describe('resolveHeader', () => {
  it('ignores case, spaces, underscores and hyphens', () => {
    expect(resolveHeader('demolay_id')?.header).toBe('DeMolay ID');
    expect(resolveHeader('  LAST-NAME ')?.header).toBe('Last Name');
    expect(resolveHeader('preferred email')?.header).toBe('Preferred Email');
  });

  it('accepts the second export\'s variants', () => {
    expect(resolveHeader('Age')?.header).toBe('Age (limited profiles)');
    expect(resolveHeader('Positions (eScribe)')?.header).toBe('Positions');
  });

  it('answers null for a header with no column, which then goes to the extra columns', () => {
    expect(resolveHeader('Current Positions')).toBeNull();
    expect(resolveHeader('Something New')).toBeNull();
  });
});
