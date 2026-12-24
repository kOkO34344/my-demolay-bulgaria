import { describe, expect, it } from 'vitest';

import { ascii } from '@/test/fixtures/binary';
import { jpegWithExif } from '@/test/fixtures/jpegWithExif';
import { pngWithText } from '@/test/fixtures/pngWithText';
import { webpWithExif } from '@/test/fixtures/webpWithExif';

import { containsMetadata } from './imageScrub.sniff';

const ALL = { exif: true, gps: true, xmp: true };
const NONE = { exif: false, gps: false, xmp: false };

describe('containsMetadata', () => {
  it('finds EXIF, GPS and XMP in every fixture format', () => {
    expect(containsMetadata(jpegWithExif())).toEqual(ALL);
    expect(containsMetadata(pngWithText())).toEqual(ALL);
    expect(containsMetadata(webpWithExif())).toEqual(ALL);
  });

  it('reads the GPS directory pointer itself, not the XMP, to say GPS', () => {
    expect(containsMetadata(pngWithText({ exifOnly: true }))).toEqual({
      exif: true,
      gps: true,
      xmp: false,
    });
    // EXIF with a camera but no GPS directory.
    expect(containsMetadata(pngWithText({ exifOnly: true, gps: false }))).toEqual({
      exif: true,
      gps: false,
      xmp: false,
    });
  });

  it('reports nothing for the clean shapes an encoder writes', () => {
    expect(containsMetadata(jpegWithExif({ metadata: false }))).toEqual(NONE);
    expect(containsMetadata(pngWithText({ metadata: false }))).toEqual(NONE);
    expect(containsMetadata(webpWithExif({ metadata: false }))).toEqual(NONE);
  });

  it('treats an EXIF block it cannot read as carrying GPS', () => {
    const broken = new Uint8Array([
      0xff,
      0xd8,
      0xff,
      0xe1,
      0x00,
      0x0a,
      ...ascii('Exif\0\0'),
      0x00,
      0x00,
      0xff,
      0xd9,
    ]);
    expect(containsMetadata(broken)).toEqual({ exif: true, gps: true, xmp: false });
  });

  it('reports nothing for a file that is not an image', () => {
    expect(containsMetadata(ascii('just some text'))).toEqual(NONE);
    expect(containsMetadata(new Uint8Array(0))).toEqual(NONE);
  });
});
