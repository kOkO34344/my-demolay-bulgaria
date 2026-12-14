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

describe('registry import wording', () => {
  it('no user-facing bundle string talks about synchronisation (en and bg)', () => {
    const resources = buildResources();
    for (const locale of ['en', 'bg'] as const) {
      const offenders = strings(resources[locale])
        .filter(([, value]) => /ynchron|синхрон/i.test(value))
        .map(([key]) => `${locale}:${key}`);
      expect(offenders).toEqual([]);
    }
  });
});
