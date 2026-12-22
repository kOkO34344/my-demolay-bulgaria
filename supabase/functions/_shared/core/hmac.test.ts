import { describe, expect, it } from 'vitest';

import {
  constantTimeEqual,
  counterKey,
  hmacHex,
  randomDigits,
  randomToken,
  sha256Hex,
} from './hmac.ts';

describe('hashes', () => {
  it('match the published test vectors', async () => {
    expect(await hmacHex('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    );
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('give counter keys that depend on the pepper, kind and subject', async () => {
    const key = await counterKey('pepper-1', 'sms_number', '+359000000900');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await counterKey('pepper-1', 'sms_number', '+359000000900')).toBe(key);
    expect(await counterKey('pepper-2', 'sms_number', '+359000000900')).not.toBe(key);
    expect(await counterKey('pepper-1', 'fn_ip', '+359000000900')).not.toBe(key);
    expect(key).not.toContain('359');
  });

  it('compares equal and different values of any length', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('', '')).toBe(true);
    for (const [a, b] of [
      ['abc', 'abd'],
      ['abc', 'ab'],
      ['ab', 'abc'],
      ['', 'a'],
    ] as const) {
      expect(constantTimeEqual(a, b)).toBe(false);
    }
  });
});

describe('random values', () => {
  it('draws six uniform digits, leading zeros kept', () => {
    const draws = 100_000;
    const seen = Array.from({ length: 6 }, () => new Array<number>(10).fill(0));
    for (let i = 0; i < draws; i += 1) {
      const code = randomDigits(6);
      if (!/^\d{6}$/.test(code)) throw new Error(`bad code of length ${code.length}`);
      for (let p = 0; p < 6; p += 1) {
        const row = seen[p] as number[];
        const digit = Number(code[p]);
        row[digit] = (row[digit] ?? 0) + 1;
      }
    }
    // 10000 expected per digit and position; 600 is more than six standard deviations.
    for (const row of seen) {
      for (const n of row) expect(Math.abs(n - draws / 10)).toBeLessThan(600);
    }
  });

  it('makes distinct url-safe tokens of 32 bytes', () => {
    const tokens = new Set(Array.from({ length: 50 }, () => randomToken(32)));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
