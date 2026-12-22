import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' }).filter(
  (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
);

describe('the core is pure', () => {
  it.each(files)('%s', (file) => {
    const source = readFileSync(path.join(import.meta.dirname, file), 'utf8');
    expect(source).not.toMatch(/Deno\.|['"](npm|jsr):/);
    const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );
    for (const specifier of specifiers) {
      // Only other core files, the templates beside them and zod (mapped in deno.json).
      expect(specifier === 'zod' || /^\.\.?\//.test(specifier), specifier).toBe(true);
      expect(specifier).not.toMatch(/^https?:/);
      if (specifier !== 'zod') {
        const target = path.resolve(import.meta.dirname, path.dirname(file), specifier);
        const inside = path.relative(path.dirname(import.meta.dirname), target);
        expect(inside, specifier).toMatch(/^(core|templates)\//);
      }
    }
  });
});
