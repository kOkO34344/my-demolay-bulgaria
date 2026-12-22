import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import bg from '../templates/notifications.bg.json' with { type: 'json' };
import en from '../templates/notifications.en.json' with { type: 'json' };

const migrations = path.join(import.meta.dirname, '../../../migrations');
const emitted = new Set(
  readdirSync(migrations)
    .filter((file) => file.endsWith('.sql'))
    .flatMap((file) => [
      ...readFileSync(path.join(migrations, file), 'utf8').matchAll(
        /'([a-zA-Z]+\.notifications\.[a-zA-Z]+)'/g,
      ),
    ])
    .map((match) => match[1] as string),
);
// The broadcast's title and body are the officer's own text, in its params.
emitted.delete('comms.notifications.broadcast');

describe('every notification a migration emits can be emailed', () => {
  it('finds the keys', () => {
    expect(emitted).toContain('messages.notifications.postPublished');
  });

  it.each([
    ['en', en],
    ['bg', bg],
  ] as const)('has a title and a body in %s', (_, templates) => {
    const all: Record<string, Record<string, string>> = templates;
    const missing = [...emitted].filter((key) => !all[key]?.title || !all[key]?.body);
    expect(missing).toEqual([]);
  });
});
