/**
 * Pixel work for event and post photos: downscale to a longest side, turn upright. Unlike the avatar
 * it keeps the whole picture (no square crop).
 */
import type { Raster } from './image.ts';

/** `source` scaled so its longest side is at most `longest` (never enlarged); each pixel averages its area. */
export function fitThumbnail(source: Raster, longest: number): Raster {
  const scale = Math.min(1, longest / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  if (width === source.width && height === source.height) return source;
  const input = source.data;
  const data = new Uint8Array(width * height * 4);
  const edgeX = (index: number) =>
    Math.min(source.width, Math.floor((index * source.width) / width));
  const edgeY = (index: number) =>
    Math.min(source.height, Math.floor((index * source.height) / height));
  for (let y = 0; y < height; y += 1) {
    const y0 = edgeY(y);
    const y1 = Math.max(y0 + 1, edgeY(y + 1));
    for (let x = 0; x < width; x += 1) {
      const x0 = edgeX(x);
      const x1 = Math.max(x0 + 1, edgeX(x + 1));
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
      const out = (y * width + x) * 4;
      if (alpha > 0) {
        data[out] = Math.round(red / alpha);
        data[out + 1] = Math.round(green / alpha);
        data[out + 2] = Math.round(blue / alpha);
        data[out + 3] = Math.round(alpha / ((x1 - x0) * (y1 - y0)));
      }
    }
  }
  return { width, height, data };
}

/** A raster of any shape turned as the EXIF orientation (1 to 8) says. */
export function uprightAny(source: Raster, orientation: number): Raster {
  if (orientation === 1) return source;
  const sw = source.width;
  const sh = source.height;
  const swap = orientation >= 5;
  const width = swap ? sh : sw;
  const height = swap ? sw : sh;
  const data = new Uint8Array(source.data.length);
  const from = new Uint32Array(source.data.slice().buffer);
  const to = new Uint32Array(data.buffer);
  const origin = (x: number, y: number): [number, number] => {
    switch (orientation) {
      case 2:
        return [sw - 1 - x, y];
      case 3:
        return [sw - 1 - x, sh - 1 - y];
      case 4:
        return [x, sh - 1 - y];
      case 5:
        return [y, x];
      case 6:
        return [y, sh - 1 - x];
      case 7:
        return [sw - 1 - y, sh - 1 - x];
      case 8:
        return [sw - 1 - y, x];
      default:
        return [x, y];
    }
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [sx, sy] = origin(x, y);
      to[y * width + x] = from[sy * sw + sx] as number;
    }
  }
  return { width, height, data };
}
