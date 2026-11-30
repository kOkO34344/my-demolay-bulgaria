import { describe, expect, it } from 'vitest';

import { PhotoError, fitWithin, preparePhoto } from './images';

describe('photo preparation', () => {
  it('fits the longest edge without enlarging', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(1080, 1920, 1600)).toEqual({ width: 900, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('rejects files that are not JPEG, PNG or WebP, and very large files', async () => {
    const gif = new File(['x'], 'a.gif', { type: 'image/gif' });
    await expect(preparePhoto(gif)).rejects.toMatchObject({ reason: 'type' });
    const huge = new File(['x'], 'b.jpg', { type: 'image/jpeg' });
    Object.defineProperty(huge, 'size', { value: 25 * 1024 * 1024 });
    await expect(preparePhoto(huge)).rejects.toBeInstanceOf(PhotoError);
    await expect(preparePhoto(huge)).rejects.toMatchObject({ reason: 'size' });
  });
});
