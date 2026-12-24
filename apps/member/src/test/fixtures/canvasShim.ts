import { vi, type Mock } from 'vitest';

import type { Bytes } from './binary';

import { jpegWithExif } from './jpegWithExif';
import { pngWithText } from './pngWithText';
import { webpWithExif } from './webpWithExif';

/**
 * jsdom has no canvas and no image decoder. This shim stands in for the encoder: whatever was
 * drawn, it returns a clean synthetic image of the requested type and the canvas size, built from
 * nothing but those two values. It never sees the input file's bytes, exactly like a real canvas,
 * which only holds pixels. A scrubber that passed the original bytes through would therefore
 * still be caught: its output would carry the fixture's metadata.
 */
export function cleanEncoded(type: string, width: number, height: number): Bytes {
  if (type === 'image/png') return pngWithText({ width, height, metadata: false });
  if (type === 'image/webp') return webpWithExif({ width, height, metadata: false });
  return jpegWithExif({ width, height, metadata: false });
}

type Rect = (x: number, y: number, w: number, h: number) => void;

export interface ContextCalls {
  fillStyle: unknown;
  drawImage: Mock<(source: never, dx: number, dy: number, dw: number, dh: number) => void>;
  setTransform: Mock<(a: number, b: number, c: number, d: number, e: number, f: number) => void>;
  fillRect: Mock<Rect>;
  clearRect: Mock<Rect>;
}

/** A recording 2D context (the subset the scrubber uses). */
export function shimContext(): ContextCalls {
  return {
    fillStyle: '#000000',
    drawImage: vi.fn(),
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
  };
}

/**
 * Installs the shim on `HTMLCanvasElement.prototype` (getContext, toDataURL, toBlob) for code that
 * creates a real `<canvas>`. `webp: false` makes the encoder behave like a browser that cannot
 * write WebP (it falls back to PNG). The spies are undone by `restoreMocks`.
 */
export function installCanvasShim({ webp = true }: { webp?: boolean } = {}): ContextCalls {
  const context = shimContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => context as unknown as CanvasRenderingContext2D,
  );
  const actualType = (type: string | undefined) =>
    type === 'image/jpeg' || (type === 'image/webp' && webp) ? type : 'image/png';
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function toDataURL(
    this: HTMLCanvasElement,
    type?: string,
  ) {
    const actual = actualType(type);
    let binary = '';
    for (const byte of cleanEncoded(actual, this.width, this.height))
      binary += String.fromCharCode(byte);
    return `data:${actual};base64,${btoa(binary)}`;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function toBlob(
    this: HTMLCanvasElement,
    callback: BlobCallback,
    type?: string,
  ) {
    const actual = actualType(type);
    const blob = new Blob([cleanEncoded(actual, this.width, this.height)], { type: actual });
    setTimeout(() => callback(blob), 0);
  });
  return context;
}

/**
 * Stands in for `createImageBitmap`: reports the given decoded size. With `honourOrientation`, a
 * call that asks for `imageOrientation: 'from-image'` gets the size after the EXIF turn
 * (`upright`), as a browser would; any other call gets the stored size.
 */
export function installBitmapShim({
  width,
  height,
  upright,
}: {
  width: number;
  height: number;
  upright?: { width: number; height: number };
}): Mock<(file: Blob, options?: ImageBitmapOptions) => Promise<ImageBitmap>> {
  const close = vi.fn();
  const fake = vi.fn((_file: Blob, options?: ImageBitmapOptions) => {
    const size =
      upright && options?.imageOrientation === 'from-image' ? upright : { width, height };
    return Promise.resolve({ ...size, close } as unknown as ImageBitmap);
  });
  vi.stubGlobal('createImageBitmap', fake);
  return fake;
}
