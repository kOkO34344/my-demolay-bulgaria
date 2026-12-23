import { describe, expect, it } from 'vitest';

import { normalizeLanguage, pickLocalized } from './locale.ts';
import { escapeHtml, interpolate, plural, wrapEmail, type EmailInput } from './render.ts';

const input: EmailInput = {
  lang: 'bg',
  subject: 'Тема\r\nBcc: x@example.org',
  preheader: 'кратко',
  paragraphs: ['Здравейте <script>alert(1)</script> & "вие"'],
  code: { label: 'Вашият код', value: '012345' },
  button: { label: 'Отворете', url: 'https://app.example.org/notifications?a=1&b=2' },
  footer: ['My DeMolay Bulgaria'],
  footerLink: { label: 'Настройки', url: 'https://app.example.org/settings' },
};

describe('interpolate', () => {
  it('reads localized params in the language, then the other, then empty', () => {
    const params = {
      title: { en: 'Meeting', bg: 'Сбирка' },
      only: { en: 'English only', bg: '' },
      none: { en: '', bg: '' },
      n: 3,
      o: { a: 1 },
    };
    expect(interpolate('{{title}}|{{ only }}|{{none}}|{{n}}|{{o}}|{{missing}}', params, 'bg')).toBe(
      'Сбирка|English only||3||',
    );
    expect(interpolate('{{title}}', params, 'en')).toBe('Meeting');
    expect(interpolate('{{constructor}}', {}, 'en')).toBe('');
  });
});

describe('language', () => {
  it('defaults to Bulgarian', () => {
    expect(normalizeLanguage('EN ')).toBe('en');
    for (const value of [undefined, null, 'de', 'bg', 3]) {
      expect(normalizeLanguage(value)).toBe('bg');
    }
    expect(pickLocalized({ en: 'a' }, 'bg')).toBe('a');
    expect(pickLocalized({}, 'bg')).toBe('');
  });

  it('picks the plural suffix', () => {
    expect(plural('x.items', 1, 'en')).toBe('x.items_one');
    expect(plural('x.items', 2, 'bg')).toBe('x.items_other');
    expect(plural('x.items', 0, 'en')).toBe('x.items_other');
  });
});

describe('wrapEmail', () => {
  it('escapes every text and keeps the same content in the text part', () => {
    const { subject, text, html } = wrapEmail(input);
    expect(subject).toBe('Тема Bcc: x@example.org');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;вие&quot;');
    expect(html).toContain('<html lang="bg">');
    expect(html).toContain('max-width:600px');
    expect(html).toContain('a=1&amp;b=2');
    for (const part of ['012345', input.button!.url, input.footerLink!.url, 'Вашият код']) {
      expect(text).toContain(part);
    }
    expect(html).toContain('012345');
  });

  it('wraps long unbroken text, so a narrow screen does not scroll sideways', () => {
    const hash = 'a'.repeat(64);
    const { html } = wrapEmail({
      lang: 'en',
      subject: 'S',
      preheader: 'P',
      paragraphs: [`Hash: ${hash}`],
      footer: ['F'],
    });
    expect(html).toContain('padding:24px;overflow-wrap:anywhere;word-break:break-word">');
    expect(html).toContain(hash);
  });

  it('uses only brand colours', () => {
    const brand = ['#1E4488', '#1B365F', '#FFCF00', '#F5F7FA', '#FFFFFF', '#D9DFEA'];
    const used = wrapEmail(input).html.match(/#[0-9A-Fa-f]{6}\b/g) ?? [];
    for (const colour of used) expect(brand).toContain(colour);
  });

  it('adds a second language block with its own lang', () => {
    const { html, text } = wrapEmail({
      ...input,
      alternate: { lang: 'en', paragraphs: ['Hello'], footer: ['Bye'] },
    });
    expect(html).toContain('<div lang="en">');
    expect(html.indexOf('<div lang="bg">')).toBeLessThan(html.indexOf('<div lang="en">'));
    expect(text).toContain('Hello');
  });

  it('refuses a link that is not http', () => {
    expect(() =>
      wrapEmail({ ...input, button: { label: 'x', url: 'javascript:alert(1)' } }),
    ).toThrow();
  });

  it('escapes quotes', () => {
    expect(escapeHtml(`'"`)).toBe('&#39;&quot;');
  });
});
