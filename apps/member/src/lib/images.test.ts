import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FICTIONAL_CAMERA_MAKE,
  FICTIONAL_CAMERA_MODEL,
  blobBytes,
  dataUrlBytes,
  includesText,
} from '@/test/fixtures/binary';
import { installBitmapShim, installCanvasShim } from '@/test/fixtures/canvasShim';
import { jpegFile } from '@/test/fixtures/jpegWithExif';
import { pngFile } from '@/test/fixtures/pngWithText';
import { webpFile } from '@/test/fixtures/webpWithExif';

import { containsMetadata } from './imageScrub.sniff';
import { PhotoError, fitWithin, preparePhoto } from './images';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('photo preparation', () => {
  it('fits the longest edge without enlarging', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(1080, 1920, 1600)).toEqual({ width: 900, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('rejects files that are not JPEG, PNG or WebP, and very large files', async () => {
    const gif = new File(['x'], 'a.gif', { type: 'image/gif' });
    await expect(preparePhoto(gif)).rejects.toMatchObject({ reason: 'type' });
    const huge = new File(['x'], 'b.jpg', { type: 'image/jpeg' });
    Object.defineProperty(huge, 'size', { value: 25 * 1024 * 1024 });
    await expect(preparePhoto(huge)).rejects.toBeInstanceOf(PhotoError);
    await expect(preparePhoto(huge)).rejects.toMatchObject({ reason: 'size' });
  });

  it.each([
    ['JPEG', jpegFile],
    ['PNG', pngFile],
    ['WebP', webpFile],
  ] as const)(
    'returns a data URL with no EXIF, GPS, XMP or camera name for a %s that has them',
    async (_kind, make) => {
      const file = make({ width: 40, height: 30 });
      expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
      installBitmapShim({ width: 40, height: 30 });
      installCanvasShim();
      const photo = await preparePhoto(file);
      expect(photo.src.startsWith('data:image/jpeg;base64,')).toBe(true);
      const bytes = dataUrlBytes(photo.src);
      expect(containsMetadata(bytes)).toEqual({ exif: false, gps: false, xmp: false });
      expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
      expect(includesText(bytes, FICTIONAL_CAMERA_MODEL)).toBe(false);
      expect(photo).toMatchObject({ width: 40, height: 30 });
    },
  );
});
