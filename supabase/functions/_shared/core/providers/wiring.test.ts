import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * `createProviders` builds the email and the SMS provider together, and Gmail cannot be built without a
 * connection. A function that forgets to pass one works with every sink and fails only when Gmail is on.
 */
const functions = path.resolve(import.meta.dirname, '../../..');
const entries = readdirSync(functions)
  .map((name) => ({ name, file: path.join(functions, name, 'index.ts') }))
  .filter(({ file }) => existsSync(file))
  .map(({ name, file }) => ({ name, source: readFileSync(file, 'utf8') }))
  .filter(({ source }) => source.includes('createProviders('));

describe('functions that create providers', () => {
  it('are found', () => {
    expect(entries.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['scheduled', 'send-email', 'send-outbox', 'send-sms', 'signup']),
    );
  });

  it.each(entries)('$name passes the Gmail connection', ({ source }) => {
    expect(source.slice(source.indexOf('createProviders('))).toContain('smtpConnect');
  });
});
