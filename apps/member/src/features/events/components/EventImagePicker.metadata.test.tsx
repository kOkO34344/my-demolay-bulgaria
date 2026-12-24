import { afterEach, describe, expect, it, vi } from 'vitest';

import { containsMetadata } from '@/lib/imageScrub.sniff';
import { renderWithProviders, screen } from '@/test';
import {
  FICTIONAL_CAMERA_MAKE,
  blobBytes,
  dataUrlBytes,
  includesText,
} from '@/test/fixtures/binary';
import { installBitmapShim, installCanvasShim } from '@/test/fixtures/canvasShim';
import { webpFile } from '@/test/fixtures/webpWithExif';

import { EventImagePicker } from './EventImagePicker';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('EventImagePicker metadata', () => {
  it('stores an image with no EXIF, GPS, XMP or camera name when the picked file has them', async () => {
    const file = webpFile({ width: 1600, height: 900 }, 'event.webp');
    expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
    installBitmapShim({ width: 1600, height: 900 });
    installCanvasShim();
    const onChange = vi.fn<(src: string | null) => void>();
    const { user } = renderWithProviders(<EventImagePicker value={null} onChange={onChange} />);
    await user.upload(screen.getByTestId('event-image-input'), file);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    const src = onChange.mock.calls[0]?.[0];
    if (!src) throw new Error('no image stored');
    const bytes = dataUrlBytes(src);
    expect(containsMetadata(bytes)).toEqual({ exif: false, gps: false, xmp: false });
    expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
  });
});
