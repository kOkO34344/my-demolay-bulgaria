import { describe, expect, it } from 'vitest';

import { parseCsv } from '@/domain/rules/csvRead';

import { toRegistryRows } from './registryFile';
import { buildTemplateCsv, REGISTRY_COLUMNS } from './template';

describe('buildTemplateCsv', () => {
  it('has the header and two example rows that pass the browser checks', () => {
    const records = parseCsv(buildTemplateCsv());
    expect(records).toHaveLength(3);
    expect(records[0]?.fields).toEqual([...REGISTRY_COLUMNS]);
    const result = toRegistryRows(records);
    expect(result.problems).toEqual([]);
    expect(result.rows).toHaveLength(2);
  });

  it('contains no e-mail, phone or address column', () => {
    expect(buildTemplateCsv()).not.toMatch(/mail|phone|address/i);
  });
});
