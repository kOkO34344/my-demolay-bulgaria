import { describe, expect, it } from 'vitest';

import { buildDemoPdf } from './demoPdf';

describe('buildDemoPdf', () => {
  it('builds a PDF with the asked number of pages and a valid cross-reference table', () => {
    const text = new TextDecoder().decode(buildDemoPdf(4));
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Count 4');
    expect(text.match(/\/Type \/Page /g)).toHaveLength(4);
    const startxref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const first = Number(/xref\n0 \d+\n.*\n(\d{10})/.exec(text)?.[1]);
    expect(text.slice(first, first + 7)).toBe('1 0 obj');
  });
});
