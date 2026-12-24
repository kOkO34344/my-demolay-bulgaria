import { describe, expect, it } from 'vitest';

import { isExampleContact, parseContactAddress, readLegalContacts } from './legalContact';

describe('legalContact', () => {
  it.each(['privacy@example.invalid', ' youth@example.invalid ', 'a.b+c@sub.example.org'])(
    'accepts %j',
    (value) => {
      expect(parseContactAddress(value)).toBe(value.trim());
    },
  );

  it.each([
    '',
    '   ',
    'no-at-sign',
    'two@@example.invalid',
    'a@b',
    'a b@example.invalid',
    'a@example.invalid?subject=x',
    'a@example.invalid#x',
    '"quoted"@example.invalid',
    '<a@example.invalid>',
    'javascript:alert(1)',
    'a@example.invalid,b@example.invalid',
    `${'x'.repeat(65)}@example.invalid`,
    undefined,
    null,
    42,
  ])('rejects %j', (value) => {
    expect(parseContactAddress(value)).toBeNull();
  });

  it('reads both variables from the environment', () => {
    expect(
      readLegalContacts({
        VITE_LEGAL_PRIVACY_CONTACT: 'privacy@example.invalid',
        VITE_LEGAL_YOUTH_CONTACT: 'youth@example.invalid',
      }),
    ).toEqual({ privacy: 'privacy@example.invalid', youth: 'youth@example.invalid' });
  });

  it('falls back to the privacy contact when the youth contact is unset', () => {
    const env = { VITE_LEGAL_PRIVACY_CONTACT: 'privacy@example.invalid' };
    expect(readLegalContacts(env).youth).toBe('privacy@example.invalid');
    expect(readLegalContacts({ ...env, VITE_LEGAL_YOUTH_CONTACT: '  ' }).youth).toBe(
      'privacy@example.invalid',
    );
  });

  it('gives null for an unset or malformed value instead of guessing', () => {
    expect(readLegalContacts({})).toEqual({ privacy: null, youth: null });
    expect(
      readLegalContacts({
        VITE_LEGAL_PRIVACY_CONTACT: 'not an address',
        VITE_LEGAL_YOUTH_CONTACT: 'also not',
      }),
    ).toEqual({ privacy: null, youth: null });
  });

  it('does not fall back to the privacy contact for a malformed youth value', () => {
    expect(
      readLegalContacts({
        VITE_LEGAL_PRIVACY_CONTACT: 'privacy@example.invalid',
        VITE_LEGAL_YOUTH_CONTACT: 'broken',
      }).youth,
    ).toBeNull();
  });

  it('recognises the example values', () => {
    expect(isExampleContact('privacy@example.invalid')).toBe(true);
    expect(isExampleContact('someone@example.org')).toBe(false);
  });

  it('reads the real environment without throwing (unset in tests)', () => {
    expect(() => readLegalContacts()).not.toThrow();
  });
});
