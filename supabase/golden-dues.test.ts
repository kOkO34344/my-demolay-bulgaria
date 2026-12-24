import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/** The golden dues case lives twice: as a literal in the pgTAP file and as a fixture the mock repository is tested against. */
describe('dues golden case', () => {
  it('the pgTAP literal equals the fixture', () => {
    const sql = readFileSync(
      path.join(import.meta.dirname, 'tests/database/95_dues_golden.sql'),
      'utf8',
    );
    const literal = /\$golden\$(.*)\$golden\$/s.exec(sql)?.[1];
    expect(literal).toBeDefined();
    const fixture: unknown = JSON.parse(
      readFileSync(path.join(import.meta.dirname, 'fixtures/dues.golden.json'), 'utf8'),
    );
    expect(JSON.parse(literal ?? 'null')).toEqual(fixture);
  });
});
