/**
 * Photos for posts, prepared in the browser: the prototype has no file storage, so a picked photo
 * is downscaled to a JPEG data URL small enough to keep in the session database. A real backend
 * would upload the original and serve resized copies instead.
 *
 * Only the pixels are re-encoded through a canvas, so no metadata (EXIF, GPS, XMP, camera) reaches
 * the data URL; `images.test.ts` asserts it with a generated fixture that carries all of them. The
 * shared scrubber for uploads is `imageScrub.ts` (M2g.2).
 */

/** The picture types every picker accepts (shared with `imageScrub.ts`). HEIC is left out on purpose: Safari converts it to JPEG when the input lists `image/jpeg`. */
export const PHOTO_ACCEPT = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Largest file we try to read (phones produce 3–12 MB photos). */
export const PHOTO_MAX_INPUT_BYTES = 20 * 1024 * 1024;
/** Longest edge after downscaling, then a smaller retry if the result is still too big. */
const PASSES = [
  { maxEdge: 1600, quality: 0.82 },
  { maxEdge: 1200, quality: 0.72 },
  { maxEdge: 900, quality: 0.65 },
] as const;
/** Upper bound on the data URL (keep in step with LIMITS.photoSrc). */
const MAX_DATA_URL_LENGTH = 1_500_000;

export type PhotoErrorReason = 'type' | 'size' | 'decode';

export class PhotoError extends Error {
  readonly reason: PhotoErrorReason;
  constructor(reason: PhotoErrorReason) {
    super(`photo_${reason}`);
    this.name = 'PhotoError';
    this.reason = reason;
  }
}

export interface PreparedPhoto {
  src: string;
  width: number;
  height: number;
}

/** Scales (width, height) so the longest edge is at most `maxEdge`; never enlarges. */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decode(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    // Honours the EXIF orientation, so phone photos are not sideways.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      release: () => bitmap.close(),
    };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Checks a picked file and turns it into a downscaled JPEG.
 * @throws PhotoError ('type' unsupported format, 'size' too large, 'decode' unreadable)
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  if (!(PHOTO_ACCEPT as readonly string[]).includes(file.type)) throw new PhotoError('type');
  if (file.size > PHOTO_MAX_INPUT_BYTES) throw new PhotoError('size');

  let decoded: DecodedImage;
  try {
    decoded = await decode(file);
  } catch {
    throw new PhotoError('decode');
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new PhotoError('decode');
    for (const pass of PASSES) {
      const size = fitWithin(decoded.width, decoded.height, pass.maxEdge);
      canvas.width = size.width;
      canvas.height = size.height;
      // JPEG has no transparency: paint PNG/WebP transparency white rather than black.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(decoded.source, 0, 0, size.width, size.height);
      const src = canvas.toDataURL('image/jpeg', pass.quality);
      if (!src.startsWith('data:image/jpeg')) throw new PhotoError('decode');
      if (src.length <= MAX_DATA_URL_LENGTH) return { src, ...size };
    }
    throw new PhotoError('size');
  } finally {
    decoded.release();
  }
}
