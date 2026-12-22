import { describe, expect, it } from 'vitest';

import { toHex } from './hmac.ts';
import {
  emailCodeHash,
  normalizeEmail,
  normalizePhone,
  phoneCodeHash,
  toBytea,
} from './signupCodes.ts';

describe('normalisation is SQL’s', () => {
  it('lower-cases an address and trims spaces only', () => {
    expect(normalizeEmail('  Ivan.Petrov@Example.ORG  ')).toBe('ivan.petrov@example.org');
    expect(normalizeEmail('\ta@example.org')).toBe('\ta@example.org');
    expect(normalizePhone('  +359000000900 ')).toBe('+359000000900');
  });
});

describe('code hashes', () => {
  const hex = async (hash: Promise<Uint8Array>) => toHex(await hash);

  it('are 32 bytes and bound to the address, the kind and the pepper', async () => {
    const base = await hex(emailCodeHash('pepper', 'a@example.org', '123456'));
    expect(base).toHaveLength(64);
    expect(await hex(emailCodeHash('pepper', ' A@Example.org ', '123456'))).toBe(base);
    expect(await hex(emailCodeHash('pepper', 'b@example.org', '123456'))).not.toBe(base);
    expect(await hex(emailCodeHash('other', 'a@example.org', '123456'))).not.toBe(base);
    expect(await hex(emailCodeHash('pepper', 'a@example.org', '123457'))).not.toBe(base);
    expect(await hex(phoneCodeHash('pepper', 'a@example.org', '123456'))).not.toBe(base);
    const phone = await hex(phoneCodeHash('pepper', '+359000000900', '123456'));
    expect(await hex(phoneCodeHash('pepper', '+359000000901', '123456'))).not.toBe(phone);
  });

  it('go to PostgREST as bytea hex', () => {
    expect(toBytea(new Uint8Array([0, 15, 255]))).toBe('\\x000fff');
  });
});
