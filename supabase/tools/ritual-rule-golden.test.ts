import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import golden from '../fixtures/ritual-rule.golden.json';

// The pgTAP file cannot read the fixture, so it embeds the rows between $golden$ markers. This test keeps the
// embedded literal and supabase/fixtures/ritual-rule.golden.json identical.
describe('ritual rule golden table', () => {
  it('is embedded unchanged in the pgTAP file', () => {
    const sql = readFileSync(
      new URL('../tests/database/83_resources_ritual_upload.sql', import.meta.url),
      'utf8',
    );
    const match = /\$golden\$(.*?)\$golden\$/s.exec(sql);
    expect(match).not.toBeNull();
    expect(JSON.parse(match?.[1] ?? 'null')).toEqual(golden.rows);
  });

  it('lists every persona and case once', () => {
    const keys = golden.rows.map((r) => `${r.persona}/${r.case}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBe(
      Object.keys(golden.personas).length * Object.keys(golden.cases).length,
    );
  });
});
