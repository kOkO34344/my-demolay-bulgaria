import { describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { ScopeGlyph } from './ScopeGlyph';

describe('ScopeGlyph', () => {
  it('names the scope, and the flags, in words', () => {
    renderWithProviders(<ScopeGlyph scope="national" nationalOnly />);
    expect(screen.getByRole('img', { name: 'National, national only' })).toHaveTextContent('Na');
  });

  it('names the scope in Bulgarian and passes axe', async () => {
    const { container } = renderWithProviders(<ScopeGlyph scope="self" linked />, { lang: 'bg' });
    expect(screen.getByRole('img', { name: 'Лично, само свързани деца' })).toBeVisible();
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });
});
