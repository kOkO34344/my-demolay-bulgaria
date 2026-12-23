/**
 * What is read from an image before any decoder sees it (type, size, camera orientation) and the
 * pixel work after decoding (centre square, downscale, turn upright).
 */
export type ImageFormat = 'jpeg' | 'png' | 'webp';

export interface Size {
  width: number;
  height: number;
}

/** 8-bit RGBA, row by row. */
export interface Raster extends Size {
  data: Uint8Array | Uint8ClampedArray;
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

/** By the file's first bytes; the name and the declared type are not believed. */
export function sniff(bytes: Uint8Array): ImageFormat | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes[0] === 0x89 && ascii(bytes, 1, 7) === 'PNG\r\n\x1a\n') return 'png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp';
  return null;
}

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The marker segments of a JPEG up to the first scan. */
function* segments(bytes: Uint8Array): Generator<{ marker: number; at: number; end: number }> {
  const data = view(bytes);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return;
    const marker = bytes[offset + 1] as number;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return;
    const length = data.getUint16(offset + 2);
    yield { marker, at: offset + 4, end: Math.min(bytes.length, offset + 2 + length) };
    offset += 2 + length;
  }
}

function jpegSize(bytes: Uint8Array): Size | null {
  for (const { marker, at, end } of segments(bytes)) {
    // Start of frame: C0 to CF, except the tables C4, C8 and CC.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (at + 5 > end) return null;
      return { height: view(bytes).getUint16(at + 1), width: view(bytes).getUint16(at + 3) };
    }
  }
  return null;
}

function pngSize(bytes: Uint8Array): Size | null {
  if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') return null;
  return { width: view(bytes).getUint32(16), height: view(bytes).getUint32(20) };
}

/** The canvas of the extended header and every frame after it: the largest of them counts. */
function webpSize(bytes: Uint8Array): Size | null {
  const data = view(bytes);
  const uint24 = (at: number) => data.getUint16(at, true) | ((bytes[at + 2] as number) << 16);
  let largest: Size | null = null;
  const take = (width: number, height: number) => {
    if (!largest || width * height > largest.width * largest.height) largest = { width, height };
  };
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = ascii(bytes, offset, 4);
    const length = data.getUint32(offset + 4, true);
    const at = offset + 8;
    if (type === 'VP8X' && at + 10 <= bytes.length) take(uint24(at + 4) + 1, uint24(at + 7) + 1);
    if (type === 'VP8 ' && at + 10 <= bytes.length) {
      take(data.getUint16(at + 6, true) & 0x3fff, data.getUint16(at + 8, true) & 0x3fff);
    }
    if (type === 'VP8L' && at + 5 <= bytes.length) {
      const bits = data.getUint32(at + 1, true);
      take((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    offset = at + length + (length % 2);
  }
  return largest;
}

/** The dimensions from the header alone, or null when there are none to read. */
export function imageSize(bytes: Uint8Array, format: ImageFormat): Size | null {
  const size = { jpeg: jpegSize, png: pngSize, webp: webpSize }[format](bytes);
  return size && size.width > 0 && size.height > 0 ? size : null;
}

/**
 * The EXIF orientation of a JPEG (1 to 8, 1 when absent). A phone stores the sensor's picture and
 * says here how to turn it; the copy has no EXIF, so it must be turned for real.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  const data = view(bytes);
  for (const { marker, at, end } of segments(bytes)) {
    if (marker !== 0xe1 || ascii(bytes, at, 6) !== 'Exif\0\0') continue;
    const tiff = at + 6;
    if (tiff + 8 > end) return 1;
    const little = ascii(bytes, tiff, 2) === 'II';
    const directory = tiff + data.getUint32(tiff + 4, little);
    if (directory + 2 > end) return 1;
    const count = data.getUint16(directory, little);
    for (let index = 0; index < count; index += 1) {
      const entry = directory + 2 + index * 12;
      if (entry + 12 > end) return 1;
      if (data.getUint16(entry, little) === 0x0112) {
        const value = data.getUint16(entry + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  }
  return 1;
}

/**
 * The centre square of `source`, at most `longest` pixels a side (never enlarged), each pixel the
 * average of the area it stands for. Colour is weighted by alpha.
 */
export function squareThumbnail(source: Raster, longest: number): Raster {
  const side = Math.min(source.width, source.height);
  const size = Math.min(side, longest);
  const left = Math.floor((source.width - side) / 2);
  const top = Math.floor((source.height - side) / 2);
  const input = source.data;
  const data = new Uint8Array(size * size * 4);
  const edge = (index: number) => Math.floor((index * side) / size);
  for (let y = 0; y < size; y += 1) {
    const y0 = top + edge(y);
    const y1 = top + edge(y + 1);
    for (let x = 0; x < size; x += 1) {
      const x0 = left + edge(x);
      const x1 = left + edge(x + 1);
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let row = y0; row < y1; row += 1) {
        const end = (row * source.width + x1) * 4;
        for (let at = (row * source.width + x0) * 4; at < end; at += 4) {
          const a = input[at + 3] as number;
          red += (input[at] as number) * a;
          green += (input[at + 1] as number) * a;
          blue += (input[at + 2] as number) * a;
          alpha += a;
        }
      }
      const out = (y * size + x) * 4;
      if (alpha > 0) {
        data[out] = Math.round(red / alpha);
        data[out + 1] = Math.round(green / alpha);
        data[out + 2] = Math.round(blue / alpha);
        data[out + 3] = Math.round(alpha / ((x1 - x0) * (y1 - y0)));
      }
    }
  }
  return { width: size, height: size, data };
}

/** A square raster turned as the EXIF orientation says. */
export function upright(square: Raster, orientation: number): Raster {
  if (orientation === 1) return square;
  const size = square.width;
  const last = size - 1;
  const data = new Uint8Array(square.data.length);
  const from = new Uint32Array(square.data.slice().buffer);
  const to = new Uint32Array(data.buffer);
  // For each pixel of the result, where it comes from in the stored picture.
  const source = (x: number, y: number): [number, number] => {
    switch (orientation) {
      case 2:
        return [last - x, y];
      case 3:
        return [last - x, last - y];
      case 4:
        return [x, last - y];
      case 5:
        return [y, x];
      case 6:
        return [y, last - x];
      case 7:
        return [last - y, last - x];
      case 8:
        return [last - y, x];
      default:
        return [x, y];
    }
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [sx, sy] = source(x, y);
      to[y * size + x] = from[sy * size + sx] as number;
    }
  }
  return { width: size, height: size, data };
}
