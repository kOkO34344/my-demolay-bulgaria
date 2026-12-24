import { imageUrlSchema } from '@/domain/schemas';

/**
 * Avatar rules: three image types, at most 5 MB in, 256 px square out. EXIF (with any GPS position
 * and camera details) and every other metadata block are dropped, because only the canvas pixels
 * are re-encoded; `avatar.test.ts` asserts it with a generated JPEG that carries an EXIF GPS block.
 */
export const AVATAR_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_SIZE = 256;

export type AvatarProblem = 'type' | 'size' | 'decode' | 'tooLarge';

export class AvatarError extends Error {
  readonly problem: AvatarProblem;
  constructor(problem: AvatarProblem) {
    super(`avatar_${problem}`);
    this.name = 'AvatarError';
    this.problem = problem;
  }
}

/** Client-side checks that run before the file is read. */
export function checkAvatarFile(file: Pick<File, 'type' | 'size'>): AvatarProblem | null {
  if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return 'type';
  if (file.size > AVATAR_MAX_BYTES) return 'size';
  return null;
}

/** The centred square of an image (the part that becomes the avatar). */
export function squareCrop(
  width: number,
  height: number,
): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height);
  return { sx: Math.floor((width - side) / 2), sy: Math.floor((height - side) / 2), side };
}

export interface DecodedImage {
  width: number;
  height: number;
  draw(context: unknown, crop: { sx: number; sy: number; side: number }, size: number): void;
  close?(): void;
}

export interface AvatarCanvas {
  toDataUrl(type: string, quality: number): string;
  context: unknown;
}

export interface AvatarDeps {
  decode(file: Blob): Promise<DecodedImage>;
  createCanvas(size: number): AvatarCanvas | null;
}

/** Browser implementation: createImageBitmap and an offscreen `<canvas>`. */
export const browserAvatarDeps: AvatarDeps = {
  async decode(file) {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw(context, crop, size) {
        (context as CanvasRenderingContext2D).drawImage(
          bitmap,
          crop.sx,
          crop.sy,
          crop.side,
          crop.side,
          0,
          0,
          size,
          size,
        );
      },
      close: () => bitmap.close(),
    };
  },
  createCanvas(size) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;
    return { context, toDataUrl: (type, quality) => canvas.toDataURL(type, quality) };
  },
};

/**
 * Validates the file, crops it to a square, resizes it to 256 px and re-encodes it as JPEG through a
 * canvas (which also removes EXIF and other metadata). Returns a data URL accepted by
 * `imageUrlSchema`; throws an `AvatarError` otherwise.
 */
export async function prepareAvatar(
  file: Blob & { type: string; size: number },
  deps: AvatarDeps = browserAvatarDeps,
): Promise<string> {
  const problem = checkAvatarFile(file);
  if (problem) throw new AvatarError(problem);
  let image: DecodedImage;
  try {
    image = await deps.decode(file);
  } catch {
    throw new AvatarError('decode');
  }
  try {
    const canvas = deps.createCanvas(AVATAR_SIZE);
    if (!canvas || image.width < 1 || image.height < 1) throw new AvatarError('decode');
    image.draw(canvas.context, squareCrop(image.width, image.height), AVATAR_SIZE);
    const url = canvas.toDataUrl('image/jpeg', 0.85);
    if (!imageUrlSchema.safeParse(url).success) throw new AvatarError('tooLarge');
    return url;
  } finally {
    image.close?.();
  }
}
