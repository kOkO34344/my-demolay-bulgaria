import { describe, expect, it } from 'vitest';

import appBg from '../../../../apps/member/src/i18n/bg.json' with { type: 'json' };
import appEn from '../../../../apps/member/src/i18n/en.json' with { type: 'json' };
import systemBg from '../templates/system.bg.json' with { type: 'json' };
import systemEn from '../templates/system.en.json' with { type: 'json' };
import type { Language } from './locale.ts';
import { wrapEmail } from './render.ts';
import { loadSystemTemplates, renderSystem, type SystemKey } from './templates.ts';

const required: string[] = [
  'signup.code',
  'signup.sms',
  'invitation',
  'auth.recovery',
  'auth.emailChange.current',
  'auth.emailChange.new',
  'auth.reauthentication',
  'auth.phoneChange.sms',
  'digest.daily',
  'digest.weekly',
  'digest.item',
  'notification.wrapper',
  'alert.job',
  'alert.audit',
  'audit.checkpoint',
];

const params = (text: string) => [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
const fields = (table: typeof systemEn): [string, string][] =>
  Object.entries(table).flatMap(([id, values]) =>
    Object.entries(values as Record<string, string>).map(([name, text]): [string, string] => [
      `${id}.${name}`,
      text,
    ]),
  );

describe('system templates', () => {
  it('have the same ids, fields and params in both languages, none empty', () => {
    for (const id of required) expect(Object.keys(systemEn)).toContain(id);
    const bg = new Map(fields(systemBg));
    expect([...bg.keys()].sort()).toEqual(
      fields(systemEn)
        .map(([name]) => name)
        .sort(),
    );
    for (const [name, text] of fields(systemEn)) {
      expect(text.trim(), name).not.toBe('');
      expect(bg.get(name)?.trim(), name).not.toBe('');
      expect(params(bg.get(name) ?? ''), name).toEqual(params(text));
    }
  });

  it('keep every text message within one Cyrillic segment', () => {
    for (const language of ['en', 'bg'] as Language[]) {
      for (const id of ['signup.sms', 'auth.phoneChange.sms'] as const) {
        const { text } = renderSystem(id, language, { code: '000000', minutes: 30 });
        expect(text).toContain('000000');
        expect(text).toContain('30');
        expect(text.length, `${language} ${id}`).toBeLessThanOrEqual(70);
      }
    }
  });

  it('name the digest categories as the app does', () => {
    for (const [language, app] of [
      ['en', appEn],
      ['bg', appBg],
    ] as const) {
      for (const [name, label] of Object.entries(app.notificationCategories)) {
        const key = `category.${name}` as SystemKey;
        expect(loadSystemTemplates(language)[key]).toEqual({ text: label });
      }
    }
  });

  it('render a code email with escaped params, a text part and a language', () => {
    const t = renderSystem('invitation', 'bg', {
      inviter: '<script>x</script>',
      chapter: { en: 'Sofia', bg: 'София' },
      days: 14,
    });
    const url = 'https://app.example.org/invite/abc';
    const email = wrapEmail({
      lang: 'bg',
      subject: t.subject,
      preheader: t.preheader,
      paragraphs: [t.intro, t.expires, t.ignore],
      button: { label: t.button, url },
      footer: [t.footer],
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('lang="bg"');
    expect(email.text).toContain(url);
    expect(email.text).toContain('София');
    expect(renderSystem('auth.recovery', 'en', { minutes: 60 }).expires).toContain('60');
  });
});
