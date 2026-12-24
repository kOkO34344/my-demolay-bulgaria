/**
 * Does an encoded image still carry metadata? A tiny, dependency-free reader of the JPEG APPn
 * segments, the PNG chunks and the WebP RIFF chunks (M2g.2).
 *
 * Used by tests only, to assert that a scrubbed image carries none, and copied later into the
 * server's `image-scrub` function (M2g.7). Production code in the app must not import it (the
 * scrubber drops metadata by construction and never needs to look).
 *
 * `true` means "present, or cannot be ruled out": an EXIF block whose GPS directory cannot be read
 * counts as GPS, and XMP that names a GPS field counts as GPS too.
 */

export interface MetadataFound {
  exif: boolean;
  gps: boolean;
  xmp: boolean;
}

const XMP_JPEG = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_JPEG = 'http://ns.adobe.com/xmp/extension/\0';

function startsWithText(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function text(bytes: Uint8Array, start: number, end: number): string {
  let out = '';
  for (let i = start; i < end && i < bytes.length; i += 1)
    out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

function xmpNamesGps(bytes: Uint8Array, start: number, end: number): boolean {
  return /GPS(Latitude|Longitude|Altitude|Coordinates)|location/i.test(text(bytes, start, end));
}

/**
 * Whether a TIFF structure (an EXIF payload) points to a GPS directory. Reads IFD0 only; any
 * structure it cannot read is reported as GPS (cannot be ruled out).
 */
function tiffHasGps(bytes: Uint8Array, start: number, end: number): boolean {
  if (end - start < 8) return true;
  const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  const big = bytes[start] === 0x4d && bytes[start + 1] === 0x4d;
  if (!little && !big) return true;
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
  if (view.getUint16(2, little) !== 42) return true;
  const ifd0 = view.getUint32(4, little);
  if (ifd0 + 2 > view.byteLength) return true;
  const count = view.getUint16(ifd0, little);
  if (ifd0 + 2 + count * 12 > view.byteLength) return true;
  for (let i = 0; i < count; i += 1) {
    if (view.getUint16(ifd0 + 2 + i * 12, little) === 0x8825) return true;
  }
  return false;
}

function jpeg(bytes: Uint8Array): MetadataFound {
  const found: MetadataFound = { exif: false, gps: false, xmp: false };
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    const start = offset + 4;
    const end = Math.min(bytes.length, offset + 2 + length);
    if (marker === 0xe1) {
      if (startsWithText(bytes, start, 'Exif\0')) {
        found.exif = true;
        // "Exif\0\0" is six bytes; the TIFF header follows.
        if (tiffHasGps(bytes, start + 6, end)) found.gps = true;
      } else if (
        startsWithText(bytes, start, XMP_JPEG) ||
        startsWithText(bytes, start, XMP_EXT_JPEG)
      ) {
        found.xmp = true;
        if (xmpNamesGps(bytes, start, end)) found.gps = true;
      }
    }
    offset += 2 + length;
  }
  return found;
}

function png(bytes: Uint8Array): MetadataFound {
  const found: MetadataFound = { exif: false, gps: false, xmp: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = text(bytes, offset + 4, offset + 8);
    const start = offset + 8;
    const end = Math.min(bytes.length, start + length);
    if (type === 'eXIf') {
      found.exif = true;
      if (tiffHasGps(bytes, start, end)) found.gps = true;
    } else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      let nul = start;
      while (nul < end && bytes[nul] !== 0) nul += 1;
      const keyword = text(bytes, start, nul);
      if (keyword === 'XML:com.adobe.xmp' || /^Raw profile type xmp$/i.test(keyword)) {
        found.xmp = true;
        // A compressed packet cannot be read without inflating it: GPS cannot be ruled out.
        if (
          type === 'zTXt' ||
          (type === 'iTXt' && bytes[nul + 1] === 1) ||
          xmpNamesGps(bytes, nul, end)
        ) {
          found.gps = true;
        }
      } else if (/^Raw profile type (exif|APP1)$/i.test(keyword)) {
        // Hex-encoded EXIF: present, and its GPS directory is not read here.
        found.exif = true;
        found.gps = true;
      }
    }
    if (type === 'IEND') break;
    offset = start + length + 4;
  }
  return found;
}

function webp(bytes: Uint8Array): MetadataFound {
  const found: MetadataFound = { exif: false, gps: false, xmp: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = text(bytes, offset, offset + 4);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = Math.min(bytes.length, start + length);
    if (type === 'EXIF') {
      found.exif = true;
      // Some writers keep the JPEG "Exif\0\0" prefix inside the chunk.
      const tiff = startsWithText(bytes, start, 'Exif\0') ? start + 6 : start;
      if (tiffHasGps(bytes, tiff, end)) found.gps = true;
    } else if (type === 'XMP ') {
      found.xmp = true;
      if (xmpNamesGps(bytes, start, end)) found.gps = true;
    }
    offset = start + length + (length % 2);
  }
  return found;
}

/** Which metadata blocks a JPEG, PNG or WebP carries. Any other format reports none. */
export function containsMetadata(bytes: Uint8Array): MetadataFound {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes);
  if (startsWithText(bytes, 0, '\x89PNG\r\n\x1a\n')) return png(bytes);
  if (startsWithText(bytes, 0, 'RIFF') && startsWithText(bytes, 8, 'WEBP')) return webp(bytes);
  return { exif: false, gps: false, xmp: false };
}
