import {
  ascii,
  concat,
  exifTiff,
  u24le,
  u32le,
  xmpPacket,
  type ExifOptions,
  type Bytes,
} from './binary';

/**
 * A tiny synthetic WebP built at run time. With `metadata` (the default) it is an extended WebP
 * (`VP8X`) carrying an `EXIF` chunk with a GPS position (0.00, 0.00) and a fictional camera and an
 * `XMP ` chunk with the same. `animated` sets the animation flag and adds `ANIM` and one `ANMF`
 * frame. Without metadata and animation it is a simple lossless WebP (`VP8L` only).
 *
 * The RIFF structure, the chunk sizes and the dimension fields are real; the bitstream after the
 * `VP8L` header is a placeholder, because jsdom has no image decoder.
 */
export interface WebpFixtureOptions extends ExifOptions {
  width?: number;
  height?: number;
  metadata?: boolean;
  animated?: boolean;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 === 1 ? new Uint8Array([0]) : new Uint8Array(0);
  return concat(ascii(type), u32le(data.length), data, pad);
}

/** A `VP8L` chunk: signature 0x2f, then 14 bits width-1, 14 bits height-1, alpha, version. */
function vp8l(width: number, height: number): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14) | (1 << 28);
  return chunk('VP8L', concat(new Uint8Array([0x2f]), u32le(bits >>> 0), new Uint8Array(6)));
}

export function webpWithExif({
  width = 4,
  height = 3,
  metadata = true,
  animated = false,
  ...exif
}: WebpFixtureOptions = {}): Bytes {
  let body: Uint8Array;
  if (!metadata && !animated) {
    body = vp8l(width, height);
  } else {
    const flags = 0x10 | (metadata ? 0x08 | 0x04 : 0) | (animated ? 0x02 : 0);
    const vp8x = chunk(
      'VP8X',
      concat(new Uint8Array([flags, 0, 0, 0]), u24le(width - 1), u24le(height - 1)),
    );
    const image = animated
      ? concat(
          chunk('ANIM', concat(u32le(0), new Uint8Array([0, 0]))),
          chunk(
            'ANMF',
            concat(
              u24le(0),
              u24le(0),
              u24le(width - 1),
              u24le(height - 1),
              u24le(100),
              new Uint8Array([0]),
              vp8l(width, height),
            ),
          ),
        )
      : vp8l(width, height);
    const meta = metadata
      ? concat(chunk('EXIF', exifTiff(exif)), chunk('XMP ', xmpPacket()))
      : new Uint8Array(0);
    body = concat(vp8x, image, meta);
  }
  return concat(ascii('RIFF'), u32le(4 + body.length), ascii('WEBP'), body);
}

export function webpFile(options?: WebpFixtureOptions, name = 'picture.webp'): File {
  return new File([webpWithExif(options)], name, { type: 'image/webp' });
}
