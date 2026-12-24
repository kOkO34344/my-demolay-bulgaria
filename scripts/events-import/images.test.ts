import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

import { isReadableImage, MAX_BYTES, MAX_EDGE, readUnder, toJpegUnderLimit } from './images.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A generated picture of random noise: the worst case for JPEG size. */
async function noisePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 70 },
    },
  })
    .png()
    .toBuffer();
}

describe('toJpegUnderLimit', () => {
  it('resizes the longest edge to 2048 and returns a JPEG', async () => {
    const input = await sharp({
      create: { width: 3000, height: 1500, channels: 3, background: '#3366aa' },
    })
      .png()
      .toBuffer();
    const out = await toJpegUnderLimit(input);
    const meta = await sharp(out).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.width).toBe(MAX_EDGE);
    expect(meta.height).toBe(1024);
  });

  it('never enlarges a small picture', async () => {
    const input = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#aa3333' },
    })
      .jpeg()
      .toBuffer();
    const meta = await sharp(await toJpegUnderLimit(input)).metadata();
    expect([meta.width, meta.height]).toEqual([64, 48]);
  });

  it('keeps a noisy large picture under the bucket limit', async () => {
    const out = await toJpegUnderLimit(await noisePng(2600, 2600));
    expect(out.length).toBeLessThanOrEqual(MAX_BYTES);
    expect(MAX_BYTES).toBeLessThan(2 * 1024 * 1024);
  }, 60_000);

  it('applies the EXIF orientation', async () => {
    const input = await sharp({
      create: { width: 200, height: 100, channels: 3, background: '#000' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const meta = await sharp(await toJpegUnderLimit(input)).metadata();
    expect([meta.width, meta.height]).toEqual([100, 200]);
    expect(meta.orientation ?? 1).toBe(1);
  });
});

describe('isReadableImage and readUnder', () => {
  it('tells an image from other bytes', async () => {
    expect(await isReadableImage(await noisePng(8, 8))).toBe(true);
    expect(await isReadableImage(Buffer.from('%PDF-1.4 not an image'))).toBe(false);
  });

  it('reads inside the folder and refuses to leave it', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'events-import-img-'));
    dirs.push(dir);
    writeFileSync(path.join(dir, 'a.jpg'), 'x');
    expect((await readUnder(dir, 'a.jpg')).toString()).toBe('x');
    await expect(readUnder(dir, '../a.jpg')).rejects.toThrow('outside_photos_dir');
  });
});
