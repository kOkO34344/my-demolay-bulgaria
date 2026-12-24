import { describe, expect, it } from 'vitest';

import { buildResources, type TranslationTree } from './resources';

function strings(tree: TranslationTree, path = ''): Array<[string, string]> {
  return Object.entries(tree).flatMap(([key, value]) => {
    const here = path ? `${path}.${key}` : key;
    if (typeof value === 'string') return [[here, value] as [string, string]];
    if (value && typeof value === 'object') return strings(value, here);
    return [];
  });
}

/**
 * M2e decision 1: the chapter station is the "Scribe" in English. Only the National Secretary
 * keeps the word (owner, 2026-12-22); the codes (`ch_sec`, `CH_SECRETARY`) never show as text.
 */
describe('the chapter Scribe wording (M2e)', () => {
  it('no English bundle string says "Secretary" except the National Secretary', () => {
    const offenders = strings(buildResources().en)
      .filter(([, value]) => /secretar/i.test(value.replace(/National Secretary/g, '')))
      .filter(([, value]) => !/CH_SECRETARY/.test(value))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it('the Bulgarian titles use the owner wording', () => {
    const bg = buildResources().bg as Record<string, Record<string, Record<string, string>>>;
    expect(bg.roles?.ch_mc?.name).toBe('Главен Съветник');
    expect(bg.roles?.nat_mc?.name).toBe('Национален Главен Съветник');
    expect(bg.roles?.ch_sec?.name).toBe('Секретар на обителта');
  });
});
