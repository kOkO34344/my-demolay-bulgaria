/**
 * The shared client image scrubber (M2g.2): the first line of defence that keeps a picture's
 * location and camera details on the phone. The server scrubs again (M2g.7), so this is not
 * trusted; it only makes sure that, in the normal case, nothing private ever leaves the device.
 *
 * Every metadata block (EXIF, GPS, XMP, IPTC, ICC, thumbnails, comments) is dropped by
 * construction: the picture is decoded, drawn onto a canvas and only its pixels are re-encoded.
 * The file's own bytes are never passed through. It reads nothing but the given file and makes no
 * network call.
 */
import { PHOTO_ACCEPT, fitWithin } from './images';

export type ScrubbedImageType = (typeof PHOTO_ACCEPT)[number];

export interface ScrubbedImage {
  blob: Blob;
  width: number;
  height: number;
  type: ScrubbedImageType;
  /** The picture was animated; only its first frame was kept (the dialog says so). */
  flattened: boolean;
}

export interface ScrubOptions {
  /** Longest edge of the result in pixels (default 4096). A smaller picture is never enlarged. */
  maxEdge?: number;
  /** JPEG and WebP quality, 0 to 1 (default 0.85). PNG ignores it. */
  quality?: number;
}

/** Keys of the `imageScrub` fragment. */
export type ImageScrubReason = 'type' | 'heic' | 'tooLarge' | 'decode';

/** A refusal. It carries a reason and never the file name. */
export class ImageScrubError extends Error {
  readonly reason: ImageScrubReason;
  constructor(reason: ImageScrubReason) {
    super(`imageScrub_${reason}`);
    this.name = 'ImageScrubError';
    this.reason = reason;
  }
}

export const SCRUB_DEFAULT_MAX_EDGE = 4096;
export const SCRUB_DEFAULT_QUALITY = 0.85;
/** More pixels than this is refused before anything is drawn (40 megapixels). */
export const SCRUB_MAX_PIXELS = 40_000_000;
/** How much of the file is read to find the format, the dimensions and the orientation. */
const HEADER_BYTES = 1024 * 1024;

const HEIC_TYPES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];
const HEIC_BRANDS = [
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
];

type Kind = 'jpeg' | 'png' | 'webp' | 'heic' | 'other';

export interface ImageHeader {
  kind: Kind;
  /** Stored dimensions (before the EXIF orientation is applied), when the header gives them. */
  width?: number;
  height?: number;
  /** EXIF orientation, 1 to 8 (1 when absent). */
  orientation: number;
  animated: boolean;
}

function startsWithText(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function tiffOrientation(bytes: Uint8Array, start: number, end: number): number {
  if (end - start < 8) return 1;
  const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  if (!little && !(bytes[start] === 0x4d && bytes[start + 1] === 0x4d)) return 1;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
  const ifd0 = view.getUint32(4, little);
  if (ifd0 + 2 > view.byteLength) return 1;
  const count = view.getUint16(ifd0, little);
  for (let i = 0; i < count && ifd0 + 2 + i * 12 + 10 <= view.byteLength; i += 1) {
    const entry = ifd0 + 2 + i * 12;
    if (view.getUint16(entry, little) === 0x0112) {
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function jpegHeader(bytes: Uint8Array): ImageHeader {
  const header: ImageHeader = { kind: 'jpeg', orientation: 1, animated: false };
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if ((marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    const start = offset + 4;
    if (marker === 0xe1 && startsWithText(bytes, start, 'Exif\0')) {
      header.orientation = tiffOrientation(
        bytes,
        start + 6,
        Math.min(bytes.length, offset + 2 + length),
      );
    }
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (start + 5 <= bytes.length) {
        header.height = ((bytes[start + 1] ?? 0) << 8) | (bytes[start + 2] ?? 0);
        header.width = ((bytes[start + 3] ?? 0) << 8) | (bytes[start + 4] ?? 0);
      }
      break;
    }
    offset += 2 + length;
  }
  return header;
}

function pngHeader(bytes: Uint8Array): ImageHeader {
  const header: ImageHeader = { kind: 'png', orientation: 1, animated: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const start = offset + 8;
    if (startsWithText(bytes, offset + 4, 'IHDR') && start + 8 <= bytes.length) {
      header.width = view.getUint32(start);
      header.height = view.getUint32(start + 4);
    } else if (startsWithText(bytes, offset + 4, 'acTL')) {
      header.animated = true;
    } else if (startsWithText(bytes, offset + 4, 'eXIf')) {
      header.orientation = tiffOrientation(bytes, start, Math.min(bytes.length, start + length));
    } else if (startsWithText(bytes, offset + 4, 'IDAT')) {
      break;
    }
    offset = start + length + 4;
  }
  return header;
}

function webpHeader(bytes: Uint8Array): ImageHeader {
  const header: ImageHeader = { kind: 'webp', orientation: 1, animated: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u24 = (at: number) =>
    (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (startsWithText(bytes, offset, 'VP8X') && start + 10 <= bytes.length) {
      header.animated = ((bytes[start] ?? 0) & 0x02) !== 0;
      header.width = u24(start + 4) + 1;
      header.height = u24(start + 7) + 1;
    } else if (
      startsWithText(bytes, offset, 'VP8L') &&
      start + 5 <= bytes.length &&
      header.width === undefined
    ) {
      const bits = view.getUint32(start + 1, true);
      header.width = (bits & 0x3fff) + 1;
      header.height = ((bits >>> 14) & 0x3fff) + 1;
    } else if (
      startsWithText(bytes, offset, 'VP8 ') &&
      start + 10 <= bytes.length &&
      header.width === undefined
    ) {
      header.width = view.getUint16(start + 6, true) & 0x3fff;
      header.height = view.getUint16(start + 8, true) & 0x3fff;
    } else if (startsWithText(bytes, offset, 'EXIF')) {
      const tiff = startsWithText(bytes, start, 'Exif\0') ? start + 6 : start;
      header.orientation = tiffOrientation(bytes, tiff, Math.min(bytes.length, start + length));
    }
    offset = start + length + (length % 2);
  }
  return header;
}

/** Format, dimensions, orientation and animation from the first bytes of a file (magic bytes, not the declared type). */
export function readImageHeader(bytes: Uint8Array): ImageHeader {
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpegHeader(bytes);
    if (startsWithText(bytes, 0, '\x89PNG\r\n\x1a\n')) return pngHeader(bytes);
    if (startsWithText(bytes, 0, 'RIFF') && startsWithText(bytes, 8, 'WEBP'))
      return webpHeader(bytes);
    if (startsWithText(bytes, 4, 'ftyp')) {
      const brand = String.fromCharCode(...bytes.subarray(8, 12));
      if (HEIC_BRANDS.includes(brand)) return { kind: 'heic', orientation: 1, animated: false };
    }
  } catch {
    // A header that cannot be read is treated as an unknown format.
  }
  return { kind: 'other', orientation: 1, animated: false };
}

/** What the canvas needs from a 2D context (the browser's, or a shim in tests). */
export interface ScrubContext {
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  drawImage(source: never, dx: number, dy: number, dw: number, dh: number): void;
}

export interface ScrubSurface {
  context: ScrubContext;
  /** Resolves null when the browser cannot encode at all. */
  toBlob(type: string, quality?: number): Promise<Blob | null>;
}

export interface DecodedPicture {
  source: unknown;
  width: number;
  height: number;
  close?(): void;
}

export interface ScrubDeps {
  decode(file: Blob): Promise<DecodedPicture>;
  createSurface(width: number, height: number): ScrubSurface | null;
}

async function decodeWithImage(file: Blob): Promise<DecodedPicture> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return {
      source: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Browser implementation: `createImageBitmap` (EXIF orientation applied), else an `<img>`; a `<canvas>`. */
export const browserScrubDeps: ScrubDeps = {
  async decode(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close: () => bitmap.close(),
        };
      } catch {
        // Some browsers refuse the options bag or the format here; the <img> path may still work.
      }
    }
    return decodeWithImage(file);
  },
  createSurface(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    return {
      context: context as unknown as ScrubContext,
      toBlob: (type, quality) =>
        new Promise((resolve) => {
          canvas.toBlob(resolve, type, quality);
        }),
    };
  },
};

/** The canvas transform that turns stored pixels into upright pixels for an EXIF orientation. */
function orientationTransform(
  orientation: number,
  width: number,
  height: number,
): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, width, 0];
    case 3:
      return [-1, 0, 0, -1, width, height];
    case 4:
      return [1, 0, 0, -1, 0, height];
    case 5:
      return [0, 1, 1, 0, 0, 0];
    case 6:
      return [0, 1, -1, 0, width, 0];
    case 7:
      return [0, -1, -1, 0, width, height];
    case 8:
      return [0, -1, 1, 0, 0, height];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
}

async function readHead(file: Blob): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
}

/**
 * `scrubImage` with the decoder and the canvas given (tests pass a shim; the app uses
 * `scrubImage`, which passes the browser's).
 */
export async function scrubImageWith(
  deps: ScrubDeps,
  file: Blob,
  { maxEdge = SCRUB_DEFAULT_MAX_EDGE, quality = SCRUB_DEFAULT_QUALITY }: ScrubOptions = {},
): Promise<ScrubbedImage> {
  if (HEIC_TYPES.includes(file.type.toLowerCase())) throw new ImageScrubError('heic');
  let header: ImageHeader;
  try {
    header = readImageHeader(await readHead(file));
  } catch {
    throw new ImageScrubError('decode');
  }
  if (header.kind === 'heic') throw new ImageScrubError('heic');
  if (header.kind === 'other') throw new ImageScrubError('type');
  if (file.type !== '' && !(PHOTO_ACCEPT as readonly string[]).includes(file.type)) {
    throw new ImageScrubError('type');
  }
  if (
    header.width !== undefined &&
    header.height !== undefined &&
    header.width * header.height > SCRUB_MAX_PIXELS
  ) {
    throw new ImageScrubError('tooLarge');
  }

  let decoded: DecodedPicture;
  try {
    decoded = await deps.decode(file);
  } catch {
    throw new ImageScrubError('decode');
  }
  try {
    if (decoded.width < 1 || decoded.height < 1) throw new ImageScrubError('decode');
    if (decoded.width * decoded.height > SCRUB_MAX_PIXELS) throw new ImageScrubError('tooLarge');

    // The browser decoder applies the EXIF orientation. If the decoded size proves it did not (a
    // quarter turn that left width and height unswapped), turn the picture here instead.
    const quarterTurn = header.orientation >= 5;
    const ignored =
      quarterTurn &&
      header.width !== header.height &&
      decoded.width === header.width &&
      decoded.height === header.height;
    const orientation = ignored ? header.orientation : 1;
    const upright =
      quarterTurn && ignored
        ? { width: decoded.height, height: decoded.width }
        : { width: decoded.width, height: decoded.height };
    const size = fitWithin(upright.width, upright.height, maxEdge);
    const surface = deps.createSurface(size.width, size.height);
    if (!surface) throw new ImageScrubError('decode');

    const draw = (opaque: boolean) => {
      const { context } = surface;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, size.width, size.height);
      if (opaque) {
        // JPEG has no transparency: paint it white rather than black.
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, size.width, size.height);
      }
      context.setTransform(...orientationTransform(orientation, size.width, size.height));
      const swap = orientation >= 5;
      context.drawImage(
        decoded.source as never,
        0,
        0,
        swap ? size.height : size.width,
        swap ? size.width : size.height,
      );
      context.setTransform(1, 0, 0, 1, 0, 0);
    };

    const encode = async (type: ScrubbedImageType): Promise<Blob | null> => {
      const blob = await surface.toBlob(type, type === 'image/png' ? undefined : quality);
      // A browser that cannot encode a type falls back to PNG silently: check what came back.
      return blob && blob.type === type ? blob : null;
    };

    const wanted: ScrubbedImageType =
      header.kind === 'png' ? 'image/png' : header.kind === 'webp' ? 'image/webp' : 'image/jpeg';
    draw(wanted === 'image/jpeg');
    let blob = await encode(wanted);
    let type = wanted;
    if (!blob && wanted === 'image/webp') {
      draw(true);
      blob = await encode('image/jpeg');
      type = 'image/jpeg';
    }
    if (!blob) throw new ImageScrubError('decode');
    return { blob, width: size.width, height: size.height, type, flattened: header.animated };
  } finally {
    decoded.close?.();
  }
}

/**
 * Decodes a JPEG, PNG or WebP, applies its orientation, caps the longest edge and re-encodes only
 * the pixels, so no metadata survives. PNG stays PNG; WebP stays WebP where the browser can encode
 * it, else becomes JPEG; JPEG stays JPEG. An animated picture keeps its first frame.
 * @throws ImageScrubError ('type', 'heic', 'tooLarge' over 40 megapixels, 'decode')
 */
export function scrubImage(file: Blob, options?: ScrubOptions): Promise<ScrubbedImage> {
  return scrubImageWith(browserScrubDeps, file, options);
}
