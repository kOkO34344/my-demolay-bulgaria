import { describe, expect, it } from 'vitest';

import {
  notificationTitle,
  renderDigestEmail,
  renderNotificationEmail,
  TemplateError,
} from './notificationEmail.ts';
import type { RenderedEmail } from './render.ts';

const appBaseUrl = 'https://app.example.org';
const loc = (en: string, bg: string) => ({ en, bg });

function render(
  key: string,
  params: unknown,
  language: 'bg' | 'en' = 'en',
  category = 'announcements',
): RenderedEmail {
  return renderNotificationEmail({ key, params, language, category, appBaseUrl });
}

const CASES = [
  [
    'messages.notifications.postPublished',
    { title: loc('Meeting', 'Сбирка'), summary: loc('Bring <b> & "ties"', 'Елате <b> & "да"') },
  ],
  [
    'messages.notifications.eventPublished',
    {
      title: loc('Meeting', 'Сбирка'),
      summary: loc('Bring <b> & "ties"', 'Елате <b> & "да"'),
      date: loc('12.01.2027 18:00', '12.01.2027 18:00'),
    },
  ],
  [
    'messages.notifications.postReturned',
    { title: loc('Meeting', 'Сбирка'), reviewer: loc('Ivan', 'Иван'), note: 'Fix <b> & "this"' },
  ],
] as const;

describe.each(CASES)('%s', (key, params) => {
  it.each(['en', 'bg'] as const)('reads localized params in %s and escapes them', (language) => {
    const email = render(key, params, language);
    const word = language === 'en' ? 'Meeting' : 'Сбирка';
    expect(email.subject).toContain(word);
    expect(email.html).toContain(`<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">`);
    expect(email.html).toContain(`<html lang="${language}">`);
    expect(`${email.subject}${email.text}${email.html}`).not.toContain('[object');
    expect(email.html).not.toContain('<b>');
    expect(email.html).toContain('&lt;b&gt; &amp; &quot;');
  });
});

describe('a single notification', () => {
  const title = loc('Meeting', 'Сбирка');

  it('falls back to the other language, then to nothing', () => {
    const email = render(
      'messages.notifications.postPublished',
      { title: loc('', 'Само на български'), summary: loc('', '') },
      'en',
    );
    expect(email.subject).toBe('My DeMolay: New announcement: Само на български');
  });

  it('has the same words and links in the text part as in the HTML', () => {
    const email = render('messages.notifications.postPublished', { title, summary: 'Soon' });
    for (const piece of [
      'New announcement: Meeting',
      'Soon',
      'Open My DeMolay',
      `${appBaseUrl}/notifications`,
      'Change which emails you get',
      `${appBaseUrl}/notifications?tab=preferences`,
    ]) {
      expect(email.text).toContain(piece);
      expect(email.html).toContain(piece);
    }
  });

  it('offers no unsubscribing for account notices', () => {
    const email = render('dbCore.notifications.accountSuspended', {}, 'bg', 'account');
    expect(email.text).toContain('Профилът ви беше спрян');
    expect(email.text).not.toContain('tab=preferences');
    expect(email.html).not.toContain('tab=preferences');
  });

  it('keeps line breaks out of the subject', () => {
    const email = render('comms.notifications.broadcast', {
      title: loc('A\r\nBcc: x@example.org', 'А'),
      body: loc('Text', 'Текст'),
    });
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.html).toContain('<h1');
  });

  it('takes a broadcast in the member language, else the other one', () => {
    const params = { title: loc('Notice', 'Известие'), body: loc('', 'Само текст') };
    const email = render('comms.notifications.broadcast', params, 'en', 'system');
    expect(email.subject).toBe('My DeMolay: Notice');
    expect(email.text).toContain('Само текст');
  });

  it('says of a helpdesk update only what the template says', () => {
    const email = render('helpdeskDb.notifications.staffReplied', { secret: 'ticket text' });
    expect(email.text).not.toContain('ticket text');
  });

  it('picks the plural form by the count', () => {
    const one = render('messages.notifications.eventAlmostFull', { title, count: 1 });
    const two = render('messages.notifications.eventAlmostFull', { title, count: 2 });
    expect(one.text).toContain('Only 1 place is left.');
    expect(two.text).toContain('Only 2 places are left.');
  });

  it('uses only brand colours', () => {
    const email = render('messages.notifications.postPublished', { title, summary: 'Soon' });
    const brand = ['#1E4488', '#1B365F', '#FFCF00', '#F5F7FA', '#FFFFFF', '#D9DFEA'];
    for (const colour of email.html.match(/#[0-9a-f]{6}\b/gi) ?? []) {
      expect(brand).toContain(colour.toUpperCase());
    }
  });

  it.each([
    ['an unknown key', 'messages.notifications.nothing', {}],
    ['a prototype key', 'constructor', {}],
    ['params that are not an object', 'messages.notifications.postPublished', 'x'],
    ['a missing title', 'comms.notifications.broadcast', {}],
    ['a plural without a count', 'messages.notifications.eventAlmostFull', { title }],
  ])('refuses %s', (_, key, params) => {
    expect(() => render(key, params)).toThrow(TemplateError);
  });
});

describe('the digest', () => {
  const item = (category: string, key: string, title: string) => ({
    category,
    key,
    params: { title: loc(title, title) },
  });
  const items = [
    item('announcements', 'messages.notifications.postPublished', 'One <i>'),
    item('events', 'messages.notifications.eventPublished', 'Two'),
    item('announcements', 'messages.notifications.postPublished', 'Three'),
  ];

  it.each([
    ['en', 'weekly', 'Your weekly summary', 'Announcements', 'Events'],
    ['bg', 'daily', 'Вашето дневно обобщение', 'Съобщения', 'Събития'],
  ] as const)('lists the titles by category in %s', (language, period, subject, first, second) => {
    const email = renderDigestEmail({ items, language, period, appBaseUrl });
    expect(email.subject).toBe(`My DeMolay: ${subject}`);
    expect(email.html).toContain(`>${first}</h2>`);
    expect(email.html).toContain(`>${second}</h2>`);
    expect(email.html).toContain('One &lt;i&gt;');
    expect(email.text.indexOf(first)).toBeLessThan(email.text.indexOf('Three'));
    expect(email.text.indexOf('Three')).toBeLessThan(email.text.indexOf(second));
    expect(email.text).toContain(`${appBaseUrl}/notifications?tab=preferences`);
  });

  it('refuses no items and an item without a template', () => {
    const base = { language: 'en', period: 'daily', appBaseUrl } as const;
    expect(() => renderDigestEmail({ ...base, items: [] })).toThrow(TemplateError);
    expect(() => notificationTitle({ key: 'nothing', params: {} }, 'en')).toThrow(TemplateError);
  });
});
