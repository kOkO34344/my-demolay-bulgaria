/**
 * The WASM codecs of `@jsquash`: decode JPEG, PNG and WebP, encode WebP. Each `.wasm` file is read
 * from its npm package (the path Supabase documents for WASM) and compiled once; an instance is made
 * per call, so the memory of a large picture is not kept and a failed decode leaves nothing broken.
 */
import decodeJpeg, { init as initJpeg } from '@jsquash/jpeg/decode.js';
import decodePng, { init as initPng } from '@jsquash/png/decode.js';
import decodeWebp, { init as initWebpDecoder } from '@jsquash/webp/decode.js';
import encodeWebp, { init as initWebpEncoder } from '@jsquash/webp/encode.js';

import type { ImageFormat, Raster } from './image.ts';

export interface Codecs {
  decode(format: ImageFormat, bytes: Uint8Array): Promise<Raster>;
  /** WebP; nothing but the pixels is written, so no EXIF or GPS data survives. */
  encode(raster: Raster): Promise<Uint8Array>;
}

const QUALITY = 82;

/** Emscripten builds return an `ImageData`, which not every runtime has. */
function ensureImageData() {
  const scope = globalThis as { ImageData?: unknown };
  scope.ImageData ??= class {
    constructor(
      readonly data: Uint8ClampedArray,
      readonly width: number,
      readonly height: number,
    ) {}
  };
}

const compiled = new Map<string, Promise<WebAssembly.Module>>();

function wasm(specifier: string): Promise<WebAssembly.Module> {
  let module = compiled.get(specifier);
  if (!module) {
    module = Deno.readFile(new URL(specifier)).then((bytes) => WebAssembly.compile(bytes));
    compiled.set(specifier, module);
  }
  return module;
}

/** The SIMD build of the encoder is chosen by the library; this asks the same question it does. */
function simdSupported(): boolean {
  // A module with one vector instruction (the probe of `wasm-feature-detect`).
  return WebAssembly.validate(
    new Uint8Array([
      0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253,
      15, 253, 98, 11,
    ]),
  );
}

/** The decoders answer 8-bit RGBA; their declared type is wider. */
const rgba = ({ width, height, data }: ImageData): Raster => ({
  width,
  height,
  data: data as Uint8ClampedArray,
});

export const jsquashCodecs: Codecs = {
  async decode(format, bytes) {
    ensureImageData();
    const buffer = bytes.slice().buffer;
    if (format === 'jpeg') {
      await initJpeg(await wasm(import.meta.resolve('@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm')));
      return rgba(await decodeJpeg(buffer));
    }
    if (format === 'png') {
      await initPng(await wasm(import.meta.resolve('@jsquash/png/codec/pkg/squoosh_png_bg.wasm')));
      return rgba(await decodePng(buffer));
    }
    await initWebpDecoder(await wasm(import.meta.resolve('@jsquash/webp/codec/dec/webp_dec.wasm')));
    return rgba(await decodeWebp(buffer));
  },

  async encode(raster) {
    ensureImageData();
    const specifier = simdSupported()
      ? import.meta.resolve('@jsquash/webp/codec/enc/webp_enc_simd.wasm')
      : import.meta.resolve('@jsquash/webp/codec/enc/webp_enc.wasm');
    await initWebpEncoder(await wasm(specifier));
    const data = new Uint8ClampedArray(raster.data);
    const image = { data, width: raster.width, height: raster.height, colorSpace: 'srgb' };
    return new Uint8Array(await encodeWebp(image as ImageData, { quality: QUALITY }));
  },
};
