import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { flattenKeys } from '@/i18n/resources';

import bg from './dues.bg.json';
import en from './dues.en.json';

const MIGRATIONS = path.join(import.meta.dirname, '../../../../../supabase/migrations');

describe('dues fragment', () => {
  it('has the same keys in English and Bulgarian, none empty', () => {
    const e = flattenKeys(en);
    const b = flattenKeys(bg);
    expect([...e].sort()).toEqual([...b].sort());
    const flat = (tree: object, prefix = ''): string[] =>
      Object.entries(tree).flatMap(([k, v]) =>
        typeof v === 'object' && v !== null
          ? flat(v as object, `${prefix}${k}.`)
          : v === ''
            ? [`${prefix}${k}`]
            : [],
      );
    expect(flat(en)).toEqual([]);
    expect(flat(bg)).toEqual([]);
  });

  it('holds every error, audit and notification key the database of band 95 emits', () => {
    const text = readdirSync(MIGRATIONS)
      .filter((f) => /^202601019500\d0_dues_/.test(f))
      .map((f) => readFileSync(path.join(MIGRATIONS, f), 'utf8'))
      .join('\n');
    const keys = [...text.matchAll(/'(dues\.(?:errors|audit|notifications)\.[A-Za-z.]+)'/g)].map(
      (m) => m[1] as string,
    );
    expect(keys.length).toBeGreaterThan(20);
    const have = new Set(flattenKeys(en));
    const missing = keys.filter((k) => ![...have].some((h) => h === k || h.startsWith(`${k}.`)));
    expect(missing).toEqual([]);
    for (const dict of [en, bg] as const) {
      expect(JSON.stringify(dict)).not.toMatch(/Phase 2/);
    }
  });

  it('writes Bulgarian members in the singular "ти"', () => {
    const text = JSON.stringify(bg);
    expect(text).not.toMatch(/\b(Вашият|Вашата|Вашето|Вие|вие)\b/);
  });
});
