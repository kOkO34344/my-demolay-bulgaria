import { webcrypto } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import {
  currentRequestId,
  deriveRequestId,
  idempotent,
  newRequestId,
  sha256,
  withRequestId,
} from './requestId';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const toHex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

describe('sha256', () => {
  it('matches the FIPS 180-4 vectors', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(toHex(sha256(enc('')))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(toHex(sha256(enc('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(toHex(sha256(enc('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('agrees with node crypto on lengths around the block boundary', async () => {
    const { createHash } = await import('node:crypto');
    for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
      const data = new Uint8Array(length).map((_, i) => (i * 7 + 3) & 255);
      expect(toHex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });
});

describe('deriveRequestId', () => {
  const base = '00000000-0000-4000-8000-000000000000';

  it('pins fixed vectors', () => {
    expect(deriveRequestId(base, 'photos')).toBe('d83920e4-8cc1-51a3-9b63-12a257a54602');
    expect(deriveRequestId(base, 'image')).toBe('dc57aa98-5b98-5471-93fc-8e9b06d202b1');
  });

  it('is a version 5 UUID, stable, and distinct per label and base', () => {
    const ids = new Set<string>();
    for (const b of [base, newRequestId(), newRequestId()]) {
      for (const label of ['a', 'b', 'photos', 'image', '']) {
        const id = deriveRequestId(b, label);
        expect(id).toMatch(UUID);
        expect(id[14]).toBe('5');
        expect('89ab').toContain(id[19]);
        expect(deriveRequestId(b, label)).toBe(id);
        ids.add(id);
      }
    }
    expect(ids.size).toBe(15);
  });
});

describe('request id context', () => {
  it('newRequestId gives a v4 uuid, also without crypto.randomUUID', () => {
    expect(newRequestId()).toMatch(UUID);
    // A plain http origin has getRandomValues but no randomUUID.
    vi.stubGlobal('crypto', {
      getRandomValues: (array: Uint8Array<ArrayBuffer>) => webcrypto.getRandomValues(array),
    });
    try {
      const id = newRequestId();
      expect(id).toMatch(UUID);
      expect(id[14]).toBe('4');
      expect('89ab').toContain(id[19]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('withRequestId sets the id for the synchronous call and restores it', () => {
    expect(currentRequestId()).toBeNull();
    const result = withRequestId('outer', () => {
      expect(currentRequestId()).toBe('outer');
      withRequestId('inner', () => expect(currentRequestId()).toBe('inner'));
      expect(currentRequestId()).toBe('outer');
      return 42;
    });
    expect(result).toBe(42);
    expect(currentRequestId()).toBeNull();
  });

  it('restores the id when fn throws', () => {
    expect(() =>
      withRequestId('x', () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(currentRequestId()).toBeNull();
  });

  it('idempotent gives each action its own id', () => {
    const first = idempotent(() => currentRequestId());
    const second = idempotent(() => currentRequestId());
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(first).not.toBe(second);
  });
});
