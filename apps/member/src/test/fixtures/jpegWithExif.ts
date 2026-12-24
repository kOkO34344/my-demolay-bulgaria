import { ascii, concat, exifTiff, u16be, xmpPacket, type ExifOptions, type Bytes } from './binary';

/**
 * A tiny synthetic JPEG built at run time. With `metadata` (the default) it carries an EXIF block
 * with a GPS position (0.00, 0.00) and a fictional camera, an XMP packet with the same, an IPTC
 * block and a comment. Without it, it is the clean shape a canvas encoder produces (JFIF only).
 *
 * The markers, segment lengths and the frame header are real, so a parser reads the dimensions and
 * every segment; the entropy-coded data is a placeholder, because jsdom has no image decoder and
 * the tests give the scrubber a fake one.
 */
export interface JpegFixtureOptions extends ExifOptions {
  width?: number;
  height?: number;
  metadata?: boolean;
}

function segment(marker: number, payload: Uint8Array): Uint8Array {
  return concat(new Uint8Array([0xff, marker]), u16be(payload.length + 2), payload);
}

export function jpegWithExif({
  width = 4,
  height = 3,
  metadata = true,
  ...exif
}: JpegFixtureOptions = {}): Bytes {
  const jfif = segment(
    0xe0,
    concat(ascii('JFIF\0'), new Uint8Array([1, 1, 0]), u16be(1), u16be(1), new Uint8Array([0, 0])),
  );
  const meta = metadata
    ? [
        segment(0xe1, concat(ascii('Exif\0\0'), exifTiff(exif))),
        segment(0xe1, concat(ascii('http://ns.adobe.com/xap/1.0/\0'), xmpPacket())),
        segment(0xed, concat(ascii('Photoshop 3.0\0'), ascii('8BIM'), new Uint8Array(8))),
        segment(0xfe, ascii('Fictional comment from the Imaginary One')),
      ]
    : [];
  const dqt = segment(0xdb, concat(new Uint8Array([0]), new Uint8Array(64).fill(1)));
  const sof = segment(
    0xc0,
    concat(new Uint8Array([8]), u16be(height), u16be(width), new Uint8Array([1, 1, 0x11, 0])),
  );
  const sos = segment(0xda, new Uint8Array([1, 1, 0, 0, 0x3f, 0]));
  return concat(
    new Uint8Array([0xff, 0xd8]),
    jfif,
    ...meta,
    dqt,
    sof,
    sos,
    new Uint8Array([0x12, 0x34, 0x56]),
    new Uint8Array([0xff, 0xd9]),
  );
}

/** The same, as a `File` with a name and a declared type. */
export function jpegFile(options?: JpegFixtureOptions, name = 'photo.jpg'): File {
  return new File([jpegWithExif(options)], name, { type: 'image/jpeg' });
}
