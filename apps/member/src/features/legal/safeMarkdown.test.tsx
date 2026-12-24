import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import { axeViolations } from '@/test';

import { FIXTURE_CONTACTS, NO_CONTACTS } from './legalFixtures.test-support';
import { SafeMarkdown } from './safeMarkdown';

const FALLBACK = 'the contact in the privacy notice';

function renderMarkdown(source: string, contacts = FIXTURE_CONTACTS) {
  return render(
    <MemoryRouter>
      <SafeMarkdown source={source} contacts={contacts} contactFallback={FALLBACK} />
    </MemoryRouter>,
  );
}

// A hostile document: every line tries to put an element or a handler on the page.
const HOSTILE = [
  '<script>alert(1)</script>',
  '',
  '<img src=x onerror=alert(1)>',
  '',
  '[x](javascript:alert(1))',
  '',
  '[d](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  '',
  '<a href="https://evil.example" onclick="steal()">raw anchor</a>',
  '',
  '[v](vbscript:msgbox(1)) [p](//evil.example/x) [f](file:///etc/passwd) [j](JaVaScRiPt:alert(1))',
  '',
  '[tab](java\tscript:alert(1)) [ent](javascript&colon;alert(1))',
  '',
  '![tracking pixel](https://evil.example/pixel.png)',
  '',
  '<div onmouseover="x()" style="position:fixed">hover</div> <iframe src="https://evil.example"></iframe>',
  '',
  '<svg onload=alert(1)></svg> <style>body{display:none}</style> <object data="x"></object>',
  '',
  '<!-- comment --> &lt;b&gt; &#60;script&#62;',
  '',
  '| <b>cell</b> | [h](javascript:x) |',
  '| --- | --- |',
  '| <script>1</script> | ok |',
  '',
  '# <script>heading</script>',
  '',
  '- <img src=x onerror=y>',
  '',
  '> <iframe></iframe>',
].join('\n');

describe('SafeMarkdown: hostile input', () => {
  it('shows raw HTML, script links and handlers as text and creates no such element', () => {
    const { container } = renderMarkdown(HOSTILE);

    for (const tag of [
      'script',
      'img',
      'iframe',
      'object',
      'embed',
      'style',
      'svg',
      'b',
      'div[style]',
      'div[onmouseover]',
    ]) {
      expect(container.querySelectorAll(tag), tag).toHaveLength(0);
    }
    // Every element in the output is one of the elements of the subset.
    const allowed = new Set([
      'DIV',
      'P',
      'H3',
      'H4',
      'H5',
      'H6',
      'UL',
      'OL',
      'LI',
      'BLOCKQUOTE',
      'TABLE',
      'THEAD',
      'TBODY',
      'TR',
      'TH',
      'TD',
      'A',
      'STRONG',
      'EM',
      'CODE',
      'BR',
      'HR',
    ]);
    const tags = [...container.querySelectorAll('*')].map((el) => el.tagName);
    expect(tags.filter((tag) => !allowed.has(tag))).toEqual([]);

    // No event handler or style attribute on anything.
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of element.getAttributeNames()) {
        expect(attribute.startsWith('on'), `${element.tagName}.${attribute}`).toBe(false);
        expect(attribute).not.toBe('style');
        expect(attribute).not.toBe('src');
      }
    }
    // No link at all: every target in the document was refused.
    expect(container.querySelectorAll('a')).toHaveLength(0);

    // What was refused is on the page as literal text.
    const text = container.textContent ?? '';
    expect(text).toContain('<script>alert(1)</script>');
    expect(text).toContain('<img src=x onerror=alert(1)>');
    expect(text).toContain('[x](javascript:alert(1))');
    expect(text).toContain('[d](data:text/html;base64,');
    expect(text).toContain('<a href="https://evil.example" onclick="steal()">raw anchor</a>');
    expect(text).toContain('tracking pixel');
    expect(text).not.toContain('pixel.png');
    // Entities are not decoded: they stay as typed.
    expect(text).toContain('&lt;b&gt;');
  });

  it('is still accessible', async () => {
    const { container } = renderMarkdown(HOSTILE);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('gives an external link its safety attributes and keeps relative legal links in the app', () => {
    const { container } = renderMarkdown(
      '[site](https://example.invalid/a) [terms](/legal/terms) [mail](mailto:someone@example.invalid)',
    );
    const [site, terms, mail] = [...container.querySelectorAll('a')];
    expect(site?.getAttribute('href')).toBe('https://example.invalid/a');
    expect(site?.getAttribute('target')).toBe('_blank');
    expect(site?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(terms?.getAttribute('href')).toBe('/legal/terms');
    expect(terms?.getAttribute('target')).toBeNull();
    expect(mail?.getAttribute('href')).toBe('mailto:someone@example.invalid');
    expect(mail?.getAttribute('target')).toBeNull();
  });

  it('does not let a contact value inject anything', () => {
    const { container } = renderMarkdown('Write to {{privacy_contact}}.', {
      privacy: 'privacy@example.invalid',
      youth: null,
    });
    const link = container.querySelector('a');
    expect(link?.getAttribute('href')).toBe('mailto:privacy@example.invalid');
    expect(link?.textContent).toBe('privacy@example.invalid');
  });
});

describe('SafeMarkdown: rendering', () => {
  it('renders the constructs, with the page owning h2', () => {
    const { container } = renderMarkdown(
      [
        '# Title',
        '## Section',
        '',
        'Text **bold** *italic* `code`  ',
        'next line',
        '',
        '1. one',
        '2. two',
        '   - nested',
        '',
        '> quote',
        '',
        '---',
        '',
        '| A | B |',
        '| --- | --: |',
        '| 1 | 2 |',
      ].join('\n'),
    );
    expect(container.querySelector('h3')?.textContent).toBe('Title');
    expect(container.querySelector('h3')?.id).toBe('title');
    expect(container.querySelector('h4')?.textContent).toBe('Section');
    expect(container.querySelector('h2')).toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(container.querySelector('em')?.textContent).toBe('italic');
    expect(container.querySelector('code')?.textContent).toBe('code');
    expect(container.querySelector('br')).not.toBeNull();
    expect(container.querySelectorAll('ol > li')).toHaveLength(2);
    expect(container.querySelectorAll('ol ul > li')).toHaveLength(1);
    expect(container.querySelector('blockquote')?.textContent).toBe('quote');
    expect(container.querySelector('hr')).not.toBeNull();
    expect(container.querySelectorAll('table th')).toHaveLength(2);
    expect(container.querySelectorAll('table td')).toHaveLength(2);
  });

  it('shows the fallback sentence for a token whose contact is unset', () => {
    const { container } = renderMarkdown(
      'Ask {{privacy_contact}} or {{youth_contact}}.',
      NO_CONTACTS,
    );
    expect(container.textContent).toBe(`Ask ${FALLBACK} or ${FALLBACK}.`);
    expect(container.querySelector('a')).toBeNull();
  });

  it('sets the language on the text', () => {
    const { container } = render(
      <MemoryRouter>
        <SafeMarkdown source="x" contacts={NO_CONTACTS} contactFallback={FALLBACK} lang="bg" />
      </MemoryRouter>,
    );
    expect(container.firstElementChild?.getAttribute('lang')).toBe('bg');
  });
});

describe('features/legal source', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });

  it('never uses a raw-HTML path', () => {
    const files = walk(import.meta.dirname).filter(
      (file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/dangerouslySetInnerHTML/);
      expect(source, file).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
      expect(source, file).not.toMatch(/\beval\(|new Function\(/);
    }
  });
});
