import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { PERMISSIONS } from '@/domain';
import { buildResources, flattenKeys } from '@/i18n/resources';

/**
 * Every i18n key literal a migration emits must exist in en and bg. Namespaces are the foundation's
 * `dbCore` and the domain namespaces (see docs/milestones/M3.md, Naming), plus the existing
 * `messages`, `events`, `signup` and `validation` keys. Notification keys are prefixes: the title is
 * `<key>.title` and the body `<key>.body`.
 */
const NAMESPACES = [
  'dbCore',
  'postsDb',
  'eventsDb',
  'resourcesDb',
  'comms',
  'accounts',
  'admin',
  'integration',
  'helpdeskDb',
  'peopleDb',
  'chapterQuestionnaire',
  'legalDb',
  'eventsOpenDb',
  // the dues band's own keys; its audit action codes (dues.payment_recorded) are not translation keys
  'dues\\.errors',
  'dues\\.audit',
  'dues\\.notifications',
  'toursDb',
  'chatDb',
  'commentsDb',
  'faqDb',
  'applyDb',
  'calendarDb',
  'messages',
  'events',
  'signup',
  'validation',
];

const migrationsDir = path.join(import.meta.dirname, 'migrations');
const literal = new RegExp(`'((?:${NAMESPACES.join('|')})\\.[A-Za-z0-9_.]+)'`, 'g');
const permissionCodes = new Set<string>(PERMISSIONS);

function emittedKeys(): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'))) {
    const sql = readFileSync(path.join(migrationsDir, file), 'utf8');
    for (const match of sql.matchAll(literal)) {
      const key = match[1];
      if (key && !permissionCodes.has(key) && !found.has(key)) found.set(key, file);
    }
  }
  return found;
}

describe('i18n keys emitted by migrations', () => {
  const resources = buildResources();
  const have = {
    en: new Set(flattenKeys(resources.en)),
    bg: new Set(flattenKeys(resources.bg)),
  };
  // pluralized leaves are stored as key_one / key_other
  const exists = (locale: 'en' | 'bg', key: string): boolean =>
    [key, `${key}.title`, `${key}.body`, `${key}_one`, `${key}_other`].some((k) =>
      have[locale].has(k),
    );

  it('finds the keys the foundation emits', () => {
    const keys = [...emittedKeys().keys()];
    expect(keys).toContain('dbCore.errors.notFound');
    expect(keys).toContain('dbCore.notifications.accountSuspended');
  });

  for (const locale of ['en', 'bg'] as const) {
    it(`exists in ${locale}`, () => {
      const missing = [...emittedKeys()]
        .filter(([key]) => !exists(locale, key))
        .map(([key, file]) => `${key} (${file})`);
      expect(missing).toEqual([]);
    });
  }

  it('has a title and a body for every notification prefix', () => {
    const prefixes = [...emittedKeys().keys()].filter((k) => k.includes('.notifications.'));
    for (const locale of ['en', 'bg'] as const) {
      for (const key of prefixes) {
        expect(have[locale].has(`${key}.title`), `${locale} ${key}.title`).toBe(true);
        expect(have[locale].has(`${key}.body`), `${locale} ${key}.body`).toBe(true);
      }
    }
  });
});
