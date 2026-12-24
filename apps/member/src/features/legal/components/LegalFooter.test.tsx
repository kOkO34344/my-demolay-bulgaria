import { describe, expect, it } from 'vitest';

import { axeViolations, renderWithProviders, screen, within } from '@/test';

import { FIXTURE_CONTACTS, NO_CONTACTS } from '../legalFixtures.test-support';
import { DocumentToc } from './DocumentToc';
import { LanguageSwitch } from './LanguageSwitch';
import { LegalFooter } from './LegalFooter';
import { LegalLinks } from './LegalLinks';
import { VersionLine } from './VersionLine';

describe('LegalFooter', () => {
  it('has the five links in order and the contact from configuration', async () => {
    const { container } = renderWithProviders(<LegalFooter contacts={FIXTURE_CONTACTS} />, {
      persona: null,
    });
    const nav = screen.getByRole('navigation', { name: 'Legal information' });
    expect(
      within(nav)
        .getAllByRole('link')
        .slice(0, 5)
        .map((l) => [l.textContent, l.getAttribute('href')]),
    ).toEqual([
      ['Privacy', '/legal/privacy'],
      ['Terms', '/legal/terms'],
      ['Youth protection', '/legal/youth'],
      ['Photo consent', '/legal/photo'],
      ['Parent consent', '/legal/parent'],
    ]);
    expect(screen.getByRole('link', { name: 'privacy@example.invalid' })).toHaveAttribute(
      'href',
      'mailto:privacy@example.invalid',
    );
    expect(await axeViolations(container)).toEqual([]);
  });

  it('points to the privacy notice when no contact is configured', () => {
    renderWithProviders(<LegalFooter contacts={NO_CONTACTS} />, { persona: null });
    expect(screen.queryByRole('link', { name: /@/ })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'How to reach us is in the privacy notice.' }),
    ).toHaveAttribute('href', '/legal/privacy');
  });

  it('is in Bulgarian and accessible in the dark theme too', async () => {
    const { container } = renderWithProviders(<LegalFooter contacts={FIXTURE_CONTACTS} />, {
      persona: null,
      lang: 'bg',
      theme: 'dark',
    });
    expect(screen.getByRole('link', { name: 'Поверителност' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Съгласие на родител' })).toBeInTheDocument();
    expect(await axeViolations(container)).toEqual([]);
  });

  it('makes every target 44 px high', () => {
    renderWithProviders(<LegalFooter contacts={FIXTURE_CONTACTS} />, { persona: null });
    for (const link of screen.getAllByRole('link')) expect(link.className).toContain('min-h-11');
  });
});

describe('LegalLinks', () => {
  it('uses the full titles and can open in a new tab', () => {
    renderWithProviders(<LegalLinks openInNewTab />, { persona: null });
    const link = screen.getByRole('link', { name: 'Privacy notice' });
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getAllByRole('link')).toHaveLength(5);
  });
});

describe('VersionLine, LanguageSwitch and DocumentToc', () => {
  it('writes the version line in both languages', () => {
    renderWithProviders(<VersionLine version="2027-01" effective="2027-01-15" />, {
      persona: null,
      lang: 'bg',
    });
    expect(screen.getByText('Версия 2027-01, в сила от 15 януари 2027 г.')).toBeInTheDocument();
  });

  it('reports the chosen language', async () => {
    const chosen: string[] = [];
    const { user } = renderWithProviders(
      <LanguageSwitch lang="en" onChange={(l) => chosen.push(l)} />,
      {
        persona: null,
      },
    );
    await user.click(screen.getByRole('button', { name: 'English' }));
    await user.click(screen.getByRole('button', { name: 'Български' }));
    expect(chosen).toEqual(['bg']);
  });

  it('renders no table of contents for two headings', () => {
    const { container } = renderWithProviders(
      <DocumentToc
        headings={[
          { level: 1, id: 'a', text: 'A' },
          { level: 2, id: 'b', text: 'B' },
        ]}
      />,
      { persona: null },
    );
    expect(container.querySelector('nav')).toBeNull();
  });
});
