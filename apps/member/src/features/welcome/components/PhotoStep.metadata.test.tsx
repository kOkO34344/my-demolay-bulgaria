import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { containsMetadata } from '@/lib/imageScrub.sniff';
import { renderWithProviders, screen, waitFor } from '@/test';
import {
  FICTIONAL_CAMERA_MAKE,
  blobBytes,
  dataUrlBytes,
  includesText,
} from '@/test/fixtures/binary';
import { installBitmapShim, installCanvasShim } from '@/test/fixtures/canvasShim';
import { jpegFile } from '@/test/fixtures/jpegWithExif';

import { PhotoStep } from './PhotoStep';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PhotoStep metadata (the avatar picker of the first sign-in)', () => {
  it('stores an avatar with no EXIF, GPS, XMP or camera name through the browser path', async () => {
    const file = jpegFile({ width: 640, height: 480 }, 'me.jpg');
    expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
    installBitmapShim({ width: 640, height: 480 });
    installCanvasShim();
    const onDone = vi.fn();
    const { user } = renderWithProviders(<PhotoStep onDone={onDone} onLater={vi.fn()} />, {
      persona: 'chapter_secretary',
    });
    await user.upload(screen.getByLabelText('Choose a photo', { selector: 'input' }), file);
    await user.click(await screen.findByRole('button', { name: 'Save photo and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    const stored = db.require('members', DEMO_USER_IDS.chapter_secretary, 'member').avatarUrl;
    if (!stored) throw new Error('no avatar stored');
    const bytes = dataUrlBytes(stored);
    expect(containsMetadata(bytes)).toEqual({ exif: false, gps: false, xmp: false });
    expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
  });
});
