import { StorageApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ValidationError } from '@/data/errors';

import {
  BUCKET_LIMITS,
  SIGNED_URL_CACHE_MS,
  SIGNED_URL_EXPIRY_SECONDS,
  createUrlSigner,
  dataUrlToBlob,
  effectiveUploadLimit,
  uploadObject,
} from './storage';
import { emitSessionEvent } from './session';
import { createFakeSupabase, fail } from './testing/fakeClient';
import { authSessionFixture, uuid } from './testing/fixtures';

const MIB = 1024 * 1024;

describe('signed URLs', () => {
  let now = 1_000_000;
  const clock = () => now;
  beforeEach(() => {
    now = 1_000_000;
  });
  afterEach(() => vi.restoreAllMocks());

  it('signs a batch with one call per bucket and a 600 second expiry', async () => {
    const fake = createFakeSupabase({ now: clock });
    const urls = await fake.deps.signer.signMany('avatars', ['a/1.png', 'b/2.png', 'a/1.png']);
    expect(urls.get('a/1.png')).toMatch(/^https:\/\/fake\.test\/.*avatars\/a\/1\.png/);
    expect(urls.size).toBe(2);
    const storageCalls = fake.calls.filter((c) => c.kind === 'storage');
    expect(storageCalls).toHaveLength(1);
    expect(storageCalls[0]).toMatchObject({
      bucket: 'avatars',
      method: 'createSignedUrls',
      args: [['a/1.png', 'b/2.png'], SIGNED_URL_EXPIRY_SECONDS],
    });
    expect(SIGNED_URL_EXPIRY_SECONDS).toBe(600);
  });

  it('serves a cache hit without calling storage again', async () => {
    const fake = createFakeSupabase({ now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    const second = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(second.get('a.png')).toBe(first.get('a.png'));
    expect(fake.calls.filter((c) => c.kind === 'storage')).toHaveLength(1);
  });

  it('re-signs after 8 minutes, before the 10 minute expiry', async () => {
    const fake = createFakeSupabase({ now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    now += SIGNED_URL_CACHE_MS - 1;
    expect((await fake.deps.signer.signMany('avatars', ['a.png'])).get('a.png')).toBe(
      first.get('a.png'),
    );
    now += 1;
    const renewed = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(renewed.get('a.png')).not.toBe(first.get('a.png'));
    expect(SIGNED_URL_CACHE_MS).toBe(8 * 60 * 1000);
    expect(SIGNED_URL_CACHE_MS).toBeLessThan(SIGNED_URL_EXPIRY_SECONDS * 1000);
  });

  it('maps a path that cannot be signed to null, never an exception', async () => {
    const fake = createFakeSupabase({
      storage: {
        signedUrl: (_b, path) => (path === 'denied.png' ? null : `https://x.test/${path}`),
      },
    });
    const urls = await fake.deps.signer.signMany('avatars', ['ok.png', 'denied.png']);
    expect(urls.get('ok.png')).toBe('https://x.test/ok.png');
    expect(urls.get('denied.png')).toBeNull();
  });

  it('maps a failed call to nulls', async () => {
    const fake = createFakeSupabase({ storage: { signError: new Error('network') } });
    const urls = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(urls.get('a.png')).toBeNull();
  });

  it('returns nulls without a session', async () => {
    const fake = createFakeSupabase({ auth: { session: null } });
    const urls = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(urls.get('a.png')).toBeNull();
    expect(fake.calls.filter((c) => c.kind === 'storage')).toHaveLength(0);
  });

  it("puts the user id in the cache key: a second user never gets the first user's URL", async () => {
    const fake = createFakeSupabase({ userId: uuid(1), now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['shared.png']);
    fake.setSession(authSessionFixture(uuid(2)));
    const second = await fake.deps.signer.signMany('avatars', ['shared.png']);
    expect(second.get('shared.png')).not.toBe(first.get('shared.png'));
    expect(fake.calls.filter((c) => c.kind === 'storage')).toHaveLength(2);
  });

  it.each([
    ['signed_out', { type: 'signed_out' as const }],
    ['account_inactive', { type: 'account_inactive' as const }],
    ['refreshed with a different user', { type: 'refreshed' as const, userId: uuid(9) }],
  ])('clears the cache on the session event %s', async (_name, event) => {
    const fake = createFakeSupabase({ now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    emitSessionEvent(event);
    const second = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(second.get('a.png')).not.toBe(first.get('a.png'));
    fake.deps.signer.dispose();
  });

  it('keeps the cache on a refresh for the same user', async () => {
    const fake = createFakeSupabase({ now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    emitSessionEvent({ type: 'refreshed', userId: authSessionFixture().user.id });
    const second = await fake.deps.signer.signMany('avatars', ['a.png']);
    expect(second.get('a.png')).toBe(first.get('a.png'));
    fake.deps.signer.dispose();
  });

  it('clear() empties the cache (logout)', async () => {
    const fake = createFakeSupabase({ now: clock });
    const first = await fake.deps.signer.signMany('avatars', ['a.png']);
    fake.deps.signer.clear();
    expect((await fake.deps.signer.signMany('avatars', ['a.png'])).get('a.png')).not.toBe(
      first.get('a.png'),
    );
  });

  it('signs the avatar of every person reference in a DTO and nulls a refused one', async () => {
    const fake = createFakeSupabase({
      storage: { signedUrl: (_b, p) => (p.startsWith('denied') ? null : `https://x.test/${p}`) },
    });
    const person = (id: string, avatarUrl: string | null) => ({
      id,
      displayName: { en: 'A', bg: 'А' },
      avatarUrl,
    });
    const dto = {
      title: 'x',
      author: person('1', 'u1/avatar/a.png'),
      list: [
        person('2', 'denied/b.png'),
        person('3', null),
        person('4', 'https://already.test/c.png'),
      ],
    };
    const signed = await fake.deps.signer.signPersonRefs(dto);
    expect(signed.author.avatarUrl).toBe('https://x.test/u1/avatar/a.png');
    expect(signed.list[0]?.avatarUrl).toBeNull();
    expect(signed.list[1]?.avatarUrl).toBeNull();
    expect(signed.list[2]?.avatarUrl).toBe('https://already.test/c.png');
    expect(dto.author.avatarUrl).toBe('u1/avatar/a.png');
    expect(fake.calls.filter((c) => c.kind === 'storage')).toHaveLength(1);
  });

  it('createUrlSigner can be built on a client directly', () => {
    const fake = createFakeSupabase();
    const signer = createUrlSigner(fake.deps.client);
    expect(typeof signer.signMany).toBe('function');
    signer.dispose();
  });
});

describe('dataUrlToBlob', () => {
  it('decodes a base64 data URL with its type', async () => {
    const blob = dataUrlToBlob('data:image/png;base64,aGVsbG8=');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(5);
    expect(await blob.text()).toBe('hello');
  });

  it('rejects anything that is not a data URL', () => {
    expect(() => dataUrlToBlob('https://example.org/a.png')).toThrow(ValidationError);
    expect(() => dataUrlToBlob('data:image/png;base64,@@@')).toThrow(ValidationError);
  });
});

describe('upload limits', () => {
  it('limits every bucket as SQL does, and the project cap lowers resources to 50 MiB', () => {
    expect(BUCKET_LIMITS).toEqual({
      avatars: 2 * MIB,
      'post-photos': 3 * MIB,
      'event-images': 2 * MIB,
      resources: 500 * MIB,
    });
    expect(effectiveUploadLimit('avatars')).toBe(2 * MIB);
    expect(effectiveUploadLimit('post-photos')).toBe(3 * MIB);
    expect(effectiveUploadLimit('resources')).toBe(50 * MIB);
  });
});

describe('uploadObject', () => {
  const png = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: 'image/png' });

  it('uploads with upsert false and returns the path', async () => {
    const fake = createFakeSupabase();
    const path = await uploadObject(fake.deps.client, 'avatars', 'u/avatar/1.png', png(10));
    expect(path).toBe('u/avatar/1.png');
    const call = fake.calls.find((c) => c.kind === 'storage' && c.method === 'upload');
    expect(call).toMatchObject({
      bucket: 'avatars',
      args: ['u/avatar/1.png', expect.anything(), { upsert: false, contentType: 'image/png' }],
    });
  });

  it('accepts a base64 data URL', async () => {
    const fake = createFakeSupabase();
    await uploadObject(fake.deps.client, 'avatars', 'p.png', 'data:image/png;base64,aGVsbG8=');
    expect(fake.calls.some((c) => c.kind === 'storage' && c.method === 'upload')).toBe(true);
  });

  it('refuses a file over the bucket limit before any request', async () => {
    const fake = createFakeSupabase();
    const error = await uploadObject(fake.deps.client, 'avatars', 'p.png', png(2 * MIB + 1)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).fieldErrors).toEqual({
      file: 'common.errors.fileTooLarge|{"max":2}',
    });
    expect(fake.calls).toHaveLength(0);
  });

  it('applies the project cap to a 500 MiB bucket, and a lower cap when overridden', async () => {
    const fake = createFakeSupabase();
    const doc = (bytes: number) => ({ size: bytes, type: 'application/pdf' }) as unknown as Blob;
    const big = await uploadObject(
      fake.deps.client,
      'resources',
      'r/1.pdf',
      doc(50 * MIB + 1),
    ).catch((e: unknown) => e);
    expect((big as ValidationError).fieldErrors.file).toBe('common.errors.fileTooLarge|{"max":50}');
    const lower = await uploadObject(fake.deps.client, 'resources', 'r/1.pdf', doc(11 * MIB), {
      projectLimit: 10 * MIB,
    }).catch((e: unknown) => e);
    expect((lower as ValidationError).fieldErrors.file).toBe(
      'common.errors.fileTooLarge|{"max":10}',
    );
    // The 500 MiB bucket limit itself is reachable only with a larger project cap (unit test only).
    const huge = await uploadObject(fake.deps.client, 'resources', 'r/2.pdf', doc(501 * MIB), {
      projectLimit: 1000 * MIB,
    }).catch((e: unknown) => e);
    expect((huge as ValidationError).fieldErrors.file).toBe(
      'common.errors.fileTooLarge|{"max":500}',
    );
  });

  it('refuses a type the bucket does not accept', async () => {
    const fake = createFakeSupabase();
    const gif = new Blob([new Uint8Array(5)], { type: 'image/gif' });
    await expect(uploadObject(fake.deps.client, 'avatars', 'p.gif', gif)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(fake.calls).toHaveLength(0);
  });

  it('maps a Storage 413 to the same size message', async () => {
    const fake = createFakeSupabase({
      storage: { upload: () => fail(new StorageApiError('Payload too large', 413, '413')) },
    });
    const error = await uploadObject(fake.deps.client, 'avatars', 'p.png', png(10)).catch(
      (e: unknown) => e,
    );
    expect((error as ValidationError).fieldErrors.file).toContain('common.errors.fileTooLarge');
  });

  it('maps a policy refusal to Forbidden', async () => {
    const fake = createFakeSupabase({
      storage: {
        upload: () =>
          fail(new StorageApiError('new row violates row-level security policy', 403, '403')),
      },
    });
    await expect(uploadObject(fake.deps.client, 'avatars', 'p.png', png(10))).rejects.toMatchObject(
      { code: 'forbidden' },
    );
  });
});
