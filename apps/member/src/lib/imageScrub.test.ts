import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  FICTIONAL_CAMERA_MAKE,
  FICTIONAL_CAMERA_MODEL,
  blobBytes,
  includesText,
} from '@/test/fixtures/binary';
import {
  cleanEncoded,
  installBitmapShim,
  installCanvasShim,
  shimContext,
} from '@/test/fixtures/canvasShim';
import { jpegFile, jpegWithExif } from '@/test/fixtures/jpegWithExif';
import { pngFile, pngWithText } from '@/test/fixtures/pngWithText';
import { webpFile, webpWithExif } from '@/test/fixtures/webpWithExif';

import {
  ImageScrubError,
  readImageHeader,
  scrubImage,
  scrubImageWith,
  type ScrubDeps,
} from './imageScrub';
import { containsMetadata } from './imageScrub.sniff';

const NONE = { exif: false, gps: false, xmp: false };

/** A decoder and canvas shim: the decoder reports `size`, the encoder writes a clean image. */
function deps({
  size = { width: 4, height: 3 },
  webp = true,
}: { size?: { width: number; height: number }; webp?: boolean } = {}) {
  const context = shimContext();
  const close = vi.fn();
  const decode = vi.fn(() => Promise.resolve({ source: {}, ...size, close }));
  const surfaces: Array<{ width: number; height: number }> = [];
  const value: ScrubDeps = {
    decode,
    createSurface: (width, height) => {
      surfaces.push({ width, height });
      return {
        context,
        toBlob: (type) => {
          const actual = type === 'image/webp' && !webp ? 'image/png' : type;
          return Promise.resolve(new Blob([cleanEncoded(actual, width, height)], { type: actual }));
        },
      };
    },
  };
  return { value, decode, close, context, surfaces };
}

async function expectClean(blob: Blob) {
  const bytes = await blobBytes(blob);
  expect(containsMetadata(bytes)).toEqual(NONE);
  expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
  expect(includesText(bytes, FICTIONAL_CAMERA_MODEL)).toBe(false);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('scrubImage', () => {
  it.each([
    ['jpeg', jpegFile(), 'image/jpeg'],
    ['png', pngFile(), 'image/png'],
    ['webp', webpFile(), 'image/webp'],
  ] as const)(
    'sends a %s with GPS, camera and XMP out with none of them, in the same type',
    async (_kind, file, type) => {
      // The fixture does carry all three on the way in.
      expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
      const d = deps();
      const result = await scrubImageWith(d.value, file);
      expect(result.type).toBe(type);
      expect(result.blob.type).toBe(type);
      expect(result.blob).not.toBe(file);
      await expectClean(result.blob);
      expect(d.close).toHaveBeenCalled();
    },
  );

  it('never passes a small picture through as it is', async () => {
    const file = jpegFile({ width: 2, height: 2 });
    const result = await scrubImageWith(deps({ size: { width: 2, height: 2 } }).value, file);
    expect(result.blob).not.toBe(file);
    expect(await blobBytes(result.blob)).not.toEqual(await blobBytes(file));
    await expectClean(result.blob);
  });

  it('writes JPEG for a WebP when the browser cannot encode WebP, painting transparency white', async () => {
    const d = deps({ webp: false });
    const result = await scrubImageWith(d.value, webpFile());
    expect(result.type).toBe('image/jpeg');
    await expectClean(result.blob);
    expect(d.context.fillRect).toHaveBeenCalled();
  });

  it('uses the browser decoder with the EXIF orientation applied (orientation 6 turns the picture)', async () => {
    const bitmap = installBitmapShim({
      width: 40,
      height: 30,
      upright: { width: 30, height: 40 },
    });
    const context = installCanvasShim();
    const result = await scrubImage(jpegFile({ width: 40, height: 30, orientation: 6 }));
    expect(bitmap).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: 'from-image' });
    expect({ width: result.width, height: result.height }).toEqual({ width: 30, height: 40 });
    // The decoder already turned it, so the canvas does not turn it again.
    expect(context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 30, 40);
    await expectClean(result.blob);
  });

  it('turns the picture itself when the decoder ignored orientation 6', async () => {
    const d = deps({ size: { width: 40, height: 30 } });
    const result = await scrubImageWith(
      d.value,
      jpegFile({ width: 40, height: 30, orientation: 6 }),
    );
    expect({ width: result.width, height: result.height }).toEqual({ width: 30, height: 40 });
    expect(d.context.setTransform).toHaveBeenCalledWith(0, 1, -1, 0, 30, 0);
    expect(d.context.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 40, 30);
  });

  it('caps the longest edge and never enlarges', async () => {
    const big = deps({ size: { width: 6000, height: 4500 } });
    const capped = await scrubImageWith(big.value, jpegFile({ width: 6000, height: 4500 }));
    expect({ width: capped.width, height: capped.height }).toEqual({ width: 4096, height: 3072 });
    const custom = await scrubImageWith(big.value, jpegFile({ width: 6000, height: 4500 }), {
      maxEdge: 1000,
    });
    expect({ width: custom.width, height: custom.height }).toEqual({ width: 1000, height: 750 });
    const small = deps({ size: { width: 640, height: 480 } });
    const kept = await scrubImageWith(small.value, jpegFile({ width: 640, height: 480 }));
    expect({ width: kept.width, height: kept.height }).toEqual({ width: 640, height: 480 });
  });

  it('encodes JPEG at quality 0.85 by default', async () => {
    const d = deps();
    const toBlob = vi.fn((type: string) =>
      Promise.resolve(new Blob([cleanEncoded(type, 4, 3)], { type })),
    );
    const value: ScrubDeps = {
      decode: d.decode,
      createSurface: () => ({ context: d.context, toBlob }),
    };
    await scrubImageWith(value, jpegFile());
    expect(toBlob).toHaveBeenCalledWith('image/jpeg', 0.85);
  });

  it('refuses HEIC with its own reason, by declared type or by its bytes', async () => {
    const d = deps();
    const declared = new File([jpegWithExif()], 'IMG_0001.HEIC', { type: 'image/heic' });
    await expect(scrubImageWith(d.value, declared)).rejects.toMatchObject({ reason: 'heic' });
    const ftyp = new Uint8Array([
      0,
      0,
      0,
      24,
      ...'ftypheic'.split('').map((c) => c.charCodeAt(0)),
      0,
      0,
      0,
      0,
    ]);
    const sniffed = new File([ftyp], 'picture.jpg', { type: 'image/jpeg' });
    await expect(scrubImageWith(d.value, sniffed)).rejects.toMatchObject({ reason: 'heic' });
    expect(d.decode).not.toHaveBeenCalled();
  });

  it('refuses a text file named .jpg and a type outside the three, without decoding', async () => {
    const d = deps();
    const text = new File(['not a picture at all'], 'photo.jpg', { type: 'image/jpeg' });
    await expect(scrubImageWith(d.value, text)).rejects.toMatchObject({ reason: 'type' });
    const gif = new File(['GIF89a......'], 'a.gif', { type: 'image/gif' });
    await expect(scrubImageWith(d.value, gif)).rejects.toMatchObject({ reason: 'type' });
    const declaredGif = new File([jpegWithExif()], 'a.gif', { type: 'image/gif' });
    await expect(scrubImageWith(d.value, declaredGif)).rejects.toMatchObject({ reason: 'type' });
    expect(d.decode).not.toHaveBeenCalled();
  });

  it('refuses more than 40 megapixels from the header, before the decoder is called', async () => {
    const d = deps({ size: { width: 8000, height: 5125 } });
    await expect(
      scrubImageWith(d.value, jpegFile({ width: 8000, height: 5125 })),
    ).rejects.toMatchObject({ reason: 'tooLarge' });
    expect(d.decode).not.toHaveBeenCalled();
    // Exactly 40 megapixels is allowed.
    await expect(
      scrubImageWith(
        deps({ size: { width: 8000, height: 5000 } }).value,
        jpegFile({ width: 8000, height: 5000 }),
      ),
    ).resolves.toMatchObject({ width: 4096 });
  });

  it('refuses more than 40 megapixels from the decoded size, before drawing', async () => {
    // The header says 4 x 3; the decoder reports the real size.
    const d = deps({ size: { width: 9000, height: 9000 } });
    await expect(scrubImageWith(d.value, pngFile())).rejects.toMatchObject({ reason: 'tooLarge' });
    expect(d.context.drawImage).not.toHaveBeenCalled();
    expect(d.surfaces).toEqual([]);
    expect(d.close).toHaveBeenCalled();
  });

  it('flattens an animated PNG or WebP to its first frame and says so', async () => {
    const png = await scrubImageWith(deps().value, pngFile({ animated: true }));
    expect(png.flattened).toBe(true);
    expect(png.type).toBe('image/png');
    await expectClean(png.blob);
    const webp = await scrubImageWith(deps().value, webpFile({ animated: true }));
    expect(webp.flattened).toBe(true);
    await expectClean(webp.blob);
    const still = await scrubImageWith(deps().value, pngFile());
    expect(still.flattened).toBe(false);
  });

  it('reports an undecodable picture as decode', async () => {
    const value: ScrubDeps = { ...deps().value, decode: () => Promise.reject(new Error('bad')) };
    await expect(scrubImageWith(value, jpegFile())).rejects.toMatchObject({ reason: 'decode' });
  });

  it('carries a reason and never the file name in the error', async () => {
    const file = new File(['plain text'], 'Secret-Holiday-Varna.jpg', { type: 'image/jpeg' });
    const error = await scrubImageWith(deps().value, file).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImageScrubError);
    expect((error as ImageScrubError).reason).toBe('type');
    const shown = [
      String(error),
      (error as Error).message,
      JSON.stringify(error),
      (error as Error).stack ?? '',
    ];
    for (const text of shown) expect(text).not.toContain('Secret-Holiday');
  });
});

describe('readImageHeader', () => {
  it('reads the stored size and orientation of each format', () => {
    expect(readImageHeader(jpegWithExif({ width: 40, height: 30, orientation: 6 }))).toMatchObject({
      kind: 'jpeg',
      width: 40,
      height: 30,
      orientation: 6,
    });
    expect(readImageHeader(pngWithText({ width: 7, height: 5, orientation: 8 }))).toMatchObject({
      kind: 'png',
      width: 7,
      height: 5,
      orientation: 8,
      animated: false,
    });
    expect(readImageHeader(webpWithExif({ width: 9, height: 2, animated: true }))).toMatchObject({
      kind: 'webp',
      width: 9,
      height: 2,
      animated: true,
    });
    expect(
      readImageHeader(webpWithExif({ width: 300, height: 200, metadata: false })),
    ).toMatchObject({
      kind: 'webp',
      width: 300,
      height: 200,
    });
  });
});
