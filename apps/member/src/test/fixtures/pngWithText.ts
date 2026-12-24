import {
  FICTIONAL_CAMERA_MAKE,
  FICTIONAL_CAMERA_MODEL,
  ascii,
  concat,
  crc32,
  exifTiff,
  u16be,
  u32be,
  xmpPacket,
  type Bytes,
  type ExifOptions,
} from './binary';

/**
 * A tiny synthetic PNG built at run time, valid to the last CRC (the image data is an uncompressed
 * zlib stream of transparent pixels). With `metadata` (the default) it carries an `eXIf` chunk with
 * a GPS position (0.00, 0.00) and a fictional camera, an XMP packet in `iTXt`, a `tEXt` comment
 * naming the camera and a `tIME` chunk. `animated` adds an `acTL` chunk (an APNG).
 */
export interface PngFixtureOptions extends ExifOptions {
  width?: number;
  height?: number;
  metadata?: boolean;
  animated?: boolean;
  /** Only the `eXIf` chunk, no text chunks (to prove the sniffer reads `eXIf` on its own). */
  exifOnly?: boolean;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat(ascii(type), data);
  return concat(u32be(data.length), typed, u32be(crc32(typed)));
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/** A zlib stream of stored (uncompressed) deflate blocks. */
function zlibStored(raw: Uint8Array): Uint8Array {
  const blocks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let offset = 0; offset < raw.length || offset === 0; offset += 65535) {
    const piece = raw.subarray(offset, offset + 65535);
    const last = offset + 65535 >= raw.length ? 1 : 0;
    const len = piece.length;
    blocks.push(
      new Uint8Array([last, len & 0xff, (len >>> 8) & 0xff, ~len & 0xff, (~len >>> 8) & 0xff]),
      piece,
    );
    if (last) break;
  }
  blocks.push(u32be(adler32(raw)));
  return concat(...blocks);
}

export function pngWithText({
  width = 4,
  height = 3,
  metadata = true,
  animated = false,
  exifOnly = false,
  ...exif
}: PngFixtureOptions = {}): Bytes {
  const ihdr = chunk('IHDR', concat(u32be(width), u32be(height), new Uint8Array([8, 6, 0, 0, 0])));
  // RGBA scanlines, each with filter byte 0, all pixels transparent.
  const raw = new Uint8Array(height * (1 + width * 4));
  const parts: Uint8Array[] = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
  ];
  if (animated) parts.push(chunk('acTL', concat(u32be(2), u32be(0))));
  if (metadata) {
    parts.push(chunk('eXIf', exifTiff(exif)));
    if (!exifOnly) {
      parts.push(
        chunk(
          'iTXt',
          concat(ascii('XML:com.adobe.xmp\0'), new Uint8Array([0, 0]), ascii('\0\0'), xmpPacket()),
        ),
        chunk(
          'tEXt',
          ascii(`Comment\0Taken with ${FICTIONAL_CAMERA_MAKE} ${FICTIONAL_CAMERA_MODEL}`),
        ),
        chunk('tIME', concat(u16be(2026), new Uint8Array([1, 1, 0, 0, 0]))),
      );
    }
  }
  if (animated) {
    parts.push(
      chunk(
        'fcTL',
        concat(
          u32be(0),
          u32be(width),
          u32be(height),
          u32be(0),
          u32be(0),
          u16be(1),
          u16be(10),
          new Uint8Array([0, 0]),
        ),
      ),
    );
  }
  parts.push(chunk('IDAT', zlibStored(raw)), chunk('IEND', new Uint8Array(0)));
  return concat(...parts);
}

export function pngFile(options?: PngFixtureOptions, name = 'picture.png'): File {
  return new File([pngWithText(options)], name, { type: 'image/png' });
}
