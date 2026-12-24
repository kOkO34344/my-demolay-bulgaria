import { afterEach, describe, expect, it, vi } from 'vitest';

import { imageUrlSchema } from '@/domain/schemas';
import { containsMetadata } from '@/lib/imageScrub.sniff';
import {
  FICTIONAL_CAMERA_MAKE,
  blobBytes,
  dataUrlBytes,
  includesText,
} from '@/test/fixtures/binary';
import { installBitmapShim, installCanvasShim } from '@/test/fixtures/canvasShim';
import { jpegFile } from '@/test/fixtures/jpegWithExif';

import {
  AVATAR_MAX_BYTES,
  AVATAR_SIZE,
  AvatarError,
  browserAvatarDeps,
  checkAvatarFile,
  prepareAvatar,
  squareCrop,
  type AvatarDeps,
} from './avatar';

const SMALL_URL = `data:image/jpeg;base64,${'A'.repeat(2000)}`;

function deps(overrides: Partial<AvatarDeps> = {}, size = { width: 800, height: 600 }) {
  const draw = vi.fn();
  const close = vi.fn();
  const toDataUrl = vi.fn(() => SMALL_URL);
  const value: AvatarDeps = {
    decode: () => Promise.resolve({ ...size, draw, close }),
    createCanvas: () => ({ context: {}, toDataUrl }),
    ...overrides,
  };
  return { value, draw, close, toDataUrl };
}

const file = (type: string, size = 1000) =>
  ({ type, size }) as Blob & { type: string; size: number };

describe('avatar preparation', () => {
  it('rejects a wrong type and an oversized file before reading them', async () => {
    expect(checkAvatarFile({ type: 'application/pdf', size: 10 })).toBe('type');
    expect(checkAvatarFile({ type: 'image/svg+xml', size: 10 })).toBe('type');
    expect(checkAvatarFile({ type: 'image/png', size: AVATAR_MAX_BYTES + 1 })).toBe('size');
    expect(checkAvatarFile({ type: 'image/webp', size: AVATAR_MAX_BYTES })).toBeNull();
    const d = deps();
    await expect(prepareAvatar(file('text/plain'), d.value)).rejects.toMatchObject({
      problem: 'type',
    });
    await expect(
      prepareAvatar(file('image/png', AVATAR_MAX_BYTES + 1), d.value),
    ).rejects.toMatchObject({ problem: 'size' });
  });

  it('crops a centred square, resizes to 256 px and outputs a data URL the schema accepts', async () => {
    expect(squareCrop(800, 600)).toEqual({ sx: 100, sy: 0, side: 600 });
    const d = deps();
    const url = await prepareAvatar(file('image/jpeg'), d.value);
    expect(imageUrlSchema.safeParse(url).success).toBe(true);
    expect(url.length).toBeLessThan(200_000);
    expect(d.draw).toHaveBeenCalledWith({}, { sx: 100, sy: 0, side: 600 }, AVATAR_SIZE);
    expect(d.toDataUrl).toHaveBeenCalledWith('image/jpeg', expect.any(Number));
    expect(d.close).toHaveBeenCalled();
  });

  it('reports an undecodable image and a result that is still too large', async () => {
    const broken = deps({
      decode: () => Promise.reject(new Error('bad image')),
    });
    await expect(prepareAvatar(file('image/png'), broken.value)).rejects.toBeInstanceOf(
      AvatarError,
    );
    const huge = deps({
      createCanvas: () => ({
        context: {},
        toDataUrl: () => `data:image/jpeg;base64,${'A'.repeat(250_000)}`,
      }),
    });
    await expect(prepareAvatar(file('image/png'), huge.value)).rejects.toMatchObject({
      problem: 'tooLarge',
    });
  });

  it('drops the EXIF block, with its GPS position and camera, through the canvas', async () => {
    const file = jpegFile({ width: 800, height: 600 });
    expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
    installBitmapShim({ width: 800, height: 600 });
    const context = installCanvasShim();
    const url = await prepareAvatar(file, browserAvatarDeps);
    expect(imageUrlSchema.safeParse(url).success).toBe(true);
    expect(context.drawImage).toHaveBeenCalled();
    const bytes = dataUrlBytes(url);
    expect(containsMetadata(bytes)).toEqual({ exif: false, gps: false, xmp: false });
    expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
