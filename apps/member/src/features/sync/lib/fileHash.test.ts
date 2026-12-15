import { describe, expect, it } from 'vitest';

import { sha256Hex } from './fileHash';

describe('sha256Hex', () => {
  it('matches the known digest of the exact bytes', async () => {
    expect(await sha256Hex(new File(['abc'], 'a.csv'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(await sha256Hex(new File([''], 'empty.csv'))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('changes with a single byte and is lowercase hex of 64 characters', async () => {
    const a = await sha256Hex(new File(['a,b\n'], 'x.csv'));
    const b = await sha256Hex(new File(['a,b\r\n'], 'x.csv'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});
