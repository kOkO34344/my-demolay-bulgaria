import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** The bucket limit is 2 MB (2 097 152 bytes); stay a little under it. */
export const MAX_BYTES = 2_000_000;
export const MAX_EDGE = 2048;
export const START_QUALITY = 82;

/**
 * Resizes any supported image to a JPEG that fits the bucket: longest edge 2048, quality about 82 (lowered in steps, then the
 * edge shrunk, until it fits). Applies the EXIF orientation and drops the metadata (location, device).
 */
export async function toJpegUnderLimit(input: Buffer): Promise<Buffer> {
  const { default: sharp } = await import('sharp');
  let edge = MAX_EDGE;
  let quality = START_QUALITY;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const out = await sharp(input)
      .rotate()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality, mozjpeg: true })
      .toBuffer();
    if (out.length <= MAX_BYTES) return out;
    if (quality > 55) quality -= 9;
    else edge = Math.round(edge * 0.8);
  }
  throw new Error('image_too_large');
}

/** True when sharp can read the bytes as an image. */
export async function isReadableImage(input: Buffer): Promise<boolean> {
  try {
    const { default: sharp } = await import('sharp');
    const meta = await sharp(input).metadata();
    return Boolean(meta.width && meta.height);
  } catch {
    return false;
  }
}

/** Reads a file under `root`; refuses a path that leaves it (including through `..`). */
export async function readUnder(root: string, relative: string): Promise<Buffer> {
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  if (target !== base && !target.startsWith(base + path.sep)) throw new Error('outside_photos_dir');
  return readFile(target);
}
