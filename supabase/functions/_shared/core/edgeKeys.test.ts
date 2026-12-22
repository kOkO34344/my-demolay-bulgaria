import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import bg from '../../../../apps/member/src/i18n/fragments/edgeErrors.bg.json' with { type: 'json' };
import en from '../../../../apps/member/src/i18n/fragments/edgeErrors.en.json' with { type: 'json' };
import { EDGE_ERROR_KEYS, EDGE_ERROR_NAMES } from './edgeKeys.ts';

const functions = path.join(import.meta.dirname, '../..');

const used = new Set(
  readdirSync(functions, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !/(edgeKeys|\.test)\.ts$/.test(file))
    .flatMap(
      (file) =>
        readFileSync(path.join(functions, file), 'utf8').match(/edgeErrors\.errors\.\w+/g) ?? [],
    ),
);

describe('edge error keys', () => {
  it('lists every key the code uses', () => {
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((key) => !EDGE_ERROR_KEYS.includes(key))).toEqual([]);
  });

  it('has each listed key, and no other, in both languages', () => {
    const names = [...EDGE_ERROR_NAMES].sort();
    for (const bundle of [en, bg]) {
      expect(Object.keys(bundle.edgeErrors.errors).sort()).toEqual(names);
    }
  });
});
