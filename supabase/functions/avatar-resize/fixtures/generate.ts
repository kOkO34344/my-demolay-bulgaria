/**
 * The picture fixtures, drawn from arithmetic (no real photograph). The small files are committed;
 * the 16 megapixel JPEG of the limit test is built in memory.
 *   scripts/deno.sh run --allow-read --allow-write --allow-env \
 *     supabase/functions/avatar-resize/fixtures/generate.ts <directory>
 */
import encodeJpeg, { init as initJpeg } from '@jsquash/jpeg/encode.js';
import encodePng, { init as initPng } from '@jsquash/png/encode.js';
import encodeWebp, { init as initWebp } from '@jsquash/webp/encode.js';

const compile = async (specifier: string) =>
  WebAssembly.compile(await Deno.readFile(new URL(specifier)));

/** Red on the left half, blue on the right: enough to tell which way up a copy is. */
export function halves(width: number, height: number, noise = 0): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      seed = (seed * 48271) % 2147483647;
      const jitter = noise ? (seed % noise) - noise / 2 : 0;
      const left = x < width / 2;
      data.set(
        [(left ? 220 : 20) + jitter, 30 + jitter, (left ? 20 : 220) + jitter, 255],
        (y * width + x) * 4,
      );
    }
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

export async function jpeg(image: ImageData, quality = 85): Promise<Uint8Array> {
  await initJpeg(await compile(import.meta.resolve('@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm')));
  return new Uint8Array(await encodeJpeg(image, { quality }));
}

export async function png(image: ImageData): Promise<Uint8Array> {
  await initPng(await compile(import.meta.resolve('@jsquash/png/codec/pkg/squoosh_png_bg.wasm')));
  return new Uint8Array(await encodePng(image));
}

export async function webp(image: ImageData): Promise<Uint8Array> {
  await initWebp(await compile(import.meta.resolve('@jsquash/webp/codec/enc/webp_enc_simd.wasm')));
  return new Uint8Array(await encodeWebp(image));
}

/** Adds an EXIF block with an orientation and a fictional GPS position after the JPEG's first marker. */
export function withExif(file: Uint8Array, orientation: number): Uint8Array {
  // TIFF, little endian: IFD0 (orientation, GPS pointer), then the GPS IFD (latitude reference and
  // latitude 42/1 41/1 0/1) and its three rationals.
  const tiff = new Uint8Array(104);
  const view = new DataView(tiff.buffer);
  tiff.set([0x49, 0x49, 0x2a, 0x00]);
  view.setUint32(4, 8, true);
  const entry = (at: number, tag: number, type: number, count: number, value: number) => {
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    view.setUint32(at + 8, value, true);
  };
  view.setUint16(8, 2, true);
  entry(10, 0x0112, 3, 1, orientation);
  entry(22, 0x8825, 4, 1, 38);
  view.setUint16(38, 2, true);
  entry(40, 0x0001, 2, 2, 0x4e); // "N"
  entry(52, 0x0002, 5, 3, 68);
  [42, 1, 41, 1, 0, 1].forEach((value, index) => view.setUint32(68 + index * 4, value, true));
  const payload = new Uint8Array([...new TextEncoder().encode('Exif\0\0'), ...tiff]);
  const head = [0xff, 0xe1, (payload.length + 2) >> 8, (payload.length + 2) & 0xff];
  return new Uint8Array([0xff, 0xd8, ...head, ...payload, ...file.subarray(2)]);
}

/** A PNG header that claims 20 megapixels, with no picture behind it. */
export function hugeHeader(): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set(new TextEncoder().encode('IHDR'), 12);
  view.setUint32(16, 5000);
  view.setUint32(20, 4000);
  bytes.set([8, 6], 24);
  return bytes;
}

/** A JPEG that starts well and then is not one. */
export function corruptJpeg(): Uint8Array {
  const frame = [0xff, 0xc0, 0, 17, 8, 0, 64, 0, 64, 3, 1, 34, 0, 2, 17, 1, 3, 17, 1];
  return new Uint8Array([0xff, 0xd8, ...frame, ...new Array(64).fill(0x5a)]);
}

if (import.meta.main) {
  const directory = Deno.args[0];
  if (!directory) {
    console.error('usage: generate.ts <directory>');
    Deno.exit(2);
  }
  const write = (name: string, bytes: Uint8Array) => Deno.writeFile(`${directory}/${name}`, bytes);
  await write('photo-gps.jpg', withExif(await jpeg(halves(800, 600)), 1));
  await write('picture.png', await png(halves(700, 900)));
  await write('picture.webp', await webp(halves(600, 600)));
  await write('huge-header.png', hugeHeader());
  await write('corrupt.jpg', corruptJpeg());
}
