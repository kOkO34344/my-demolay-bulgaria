import { describe, expect, it } from 'vitest';

import { labelMessage } from '@/data/supabase/messageLabels';
import { PERMISSIONS, ROLES, SCOPE_LEVELS, type LocalizedMessage } from '@/domain';
import { formatDate } from '@/i18n/format';
import { resolveParam } from '@/i18n/message';

import authz from '../../../generated/authz.json' with { type: 'json' };
import labelsBg from '../templates/labels.bg.json' with { type: 'json' };
import labelsEn from '../templates/labels.en.json' with { type: 'json' };
import notificationsBg from '../templates/notifications.bg.json' with { type: 'json' };
import notificationsEn from '../templates/notifications.en.json' with { type: 'json' };
import { interpolate } from './render.ts';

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
    expect(email.html).toMatch(/<li>[^<]+: One &lt;i&gt;<\/li>/);
    expect(email.html.match(/<ul /g)).toHaveLength(2);
    expect(email.html.match(/<li>/g)).toHaveLength(3);
    expect(email.html).not.toMatch(/>- |<br>- /);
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

describe('codes and times in params', () => {
  const labels = { en: labelsEn, bg: labelsBg } as const;
  const notifications = { en: notificationsEn, bg: notificationsBg } as const;
  const codes = {
    role: authz.roles.map((role) => role.code),
    scope: [...new Set(authz.permissions.flatMap((permission) => permission.scopeLevels))],
    permission: authz.permissions.map((permission) => permission.code),
  };

  /** What the app shows: the adapter's params, resolved as `formatMessage` resolves them. */
  function appText(key: string, params: Record<string, string>, language: 'bg' | 'en'): string {
    const message = labelMessage({ kind: 'key', key, params }) as Extract<
      LocalizedMessage,
      { kind: 'key' }
    >;
    const [, name = '', field] = /^(.*)\.(title|body)$/.exec(key) ?? [];
    const template = (notifications[language] as Record<string, Record<string, string>>)[name]?.[
      field ?? ''
    ];
    const resolved = Object.fromEntries(
      Object.entries(message.params ?? {}).map(([k, v]) => [k, resolveParam(v, language)]),
    );
    return interpolate(template ?? '', resolved, language);
  }

  function emailText(key: string, params: Record<string, string>, language: 'bg' | 'en') {
    return render(key.replace(/\.body$/, ''), params, language, 'chapter').text;
  }

  it('covers every code of the database and of the app', () => {
    expect([...codes.role].sort()).toEqual([...ROLES].sort());
    expect([...codes.scope].sort()).toEqual([...SCOPE_LEVELS].sort());
    for (const code of codes.permission) expect(PERMISSIONS).toContain(code);
  });

  it.each(['en', 'bg'] as const)('has a label in %s for every code', (language) => {
    for (const name of ['role', 'scope', 'permission'] as const) {
      for (const code of codes[name]) {
        const label = (labels[language][name] as Record<string, string>)[code];
        expect(label, `${name} ${code}`).toBeTruthy();
        expect(label).not.toBe(code);
        const inApp = labelMessage({ kind: 'key', key: 'k', params: { [name]: code } });
        expect(inApp.kind === 'key' && resolveParam(inApp.params?.[name], language)).toBe(label);
      }
    }
  });

  const SAMPLES: [string, Record<string, string>][] = [
    ['messages.notifications.roleChanged.body', { role: 'ch_sec', scope: 'chapter' }],
    ['messages.notifications.roleChanged.body', { role: '', scope: '' }],
    ['messages.notifications.roleRemoved.body', { role: 'advisor', scope: 'national' }],
    [
      'messages.notifications.specialAssignmentGranted.body',
      {
        permission: 'event.create',
        start: '2026-12-31T22:30:00.000Z',
        end: '2027-06-30T12:00:00.000Z',
      },
    ],
    [
      'messages.notifications.specialAssignmentRevoked.body',
      { permission: 'attendance.manage', reason: 'chapter' },
    ],
    [
      'messages.notifications.specialAssignmentNotice.body',
      { permission: 'attendance.read', end: '2027-06-30T12:00:00.000Z' },
    ],
  ];

  describe.each(['en', 'bg'] as const)('in %s', (language) => {
    it.each(SAMPLES)('email and app say the same: %s %o', (key, params) => {
      const text = appText(key, params, language);
      expect(emailText(key, params, language)).toContain(text);
      expect(text).not.toMatch(/ch_sec|event\.create|attendance\.|T\d\d:/);
    });
  });

  it('dates are the app long date in Sofia time', () => {
    const params = {
      permission: 'event.create',
      start: '2026-12-31T22:30:00.000Z',
      end: '2027-06-30T12:00:00.000Z',
    };
    for (const language of ['en', 'bg'] as const) {
      const email = emailText(
        'messages.notifications.specialAssignmentGranted.body',
        params,
        language,
      );
      expect(email).toContain(formatDate(params.start, language, 'long'));
      expect(email).toContain(formatDate(params.end, language, 'long'));
    }
    expect(formatDate(params.start, 'en', 'long')).toBe('1 January 2027');
  });

  it('reads role changes in both languages', () => {
    const params = { role: 'ch_sec', scope: 'chapter' };
    const key = 'messages.notifications.roleChanged';
    expect(render(key, params, 'en').text).toContain(
      `Your application role is now ${labelsEn.role.ch_sec} (${labelsEn.scope.chapter}).`,
    );
    expect(render(key, params, 'bg').text).toContain(labelsBg.role.ch_sec);
    expect(render(key, params, 'bg').text).toContain(labelsBg.scope.chapter);
  });

  it('leaves unknown codes, other params and officer text alone', () => {
    const unknown = render('messages.notifications.roleRemoved', {
      role: 'new_role',
      scope: 'galaxy',
    });
    expect(unknown.text).toContain('new_role (galaxy)');
    const title = render('messages.notifications.postPublished', {
      title: 'chapter',
      summary: 'event.create 2027-06-30T12:00:00.000Z',
    });
    expect(title.subject).toContain('New announcement: chapter');
    expect(title.text).toContain('event.create 2027-06-30T12:00:00.000Z');
    const revoked = render('messages.notifications.specialAssignmentRevoked', {
      permission: 'event.create',
      reason: 'advisor',
    });
    expect(revoked.text).toContain(`${labelsEn.permission['event.create']}: advisor`);
    const notADate = render('messages.notifications.specialAssignmentNotice', {
      permission: 'event.create',
      end: 'next week',
      name: 'x',
    });
    expect(notADate.text).toContain('until next week.');
  });
});
