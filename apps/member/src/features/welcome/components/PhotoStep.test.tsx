import { describe, expect, it, vi } from 'vitest';

import { DEMO_USER_IDS } from '@/data/mock/seed/demoAccounts';
import { db } from '@/data/store';
import { fireEvent } from '@testing-library/react';
import { renderWithProviders, screen, waitFor } from '@/test';
import type { AvatarDeps } from '@/features/profile/lib/avatar';

import { PhotoStep } from './PhotoStep';

/**
 * A fixture photo that carries a GPS tag. The stored picture is what the canvas draws, never the
 * original bytes, so the tag cannot survive.
 */
const GPS_MARKER = 'GPSLatitude=42.6977';
const CLEAN = `data:image/jpeg;base64,${btoa('canvas-pixels')}`;
const deps: AvatarDeps = {
  decode: () => Promise.resolve({ width: 640, height: 480, draw: () => undefined }),
  createCanvas: () => ({ context: {}, toDataUrl: () => CLEAN }),
};

describe('PhotoStep', () => {
  it('stores the re-encoded picture and none of the original file', async () => {
    const onDone = vi.fn();
    const { user } = renderWithProviders(
      <PhotoStep onDone={onDone} onLater={vi.fn()} deps={deps} />,
      {
        persona: 'chapter_secretary',
      },
    );
    const file = new File([`JFIF Exif ${GPS_MARKER}`], 'me.jpg', { type: 'image/jpeg' });
    await user.upload(screen.getByLabelText('Choose a photo', { selector: 'input' }), file);
    await user.click(await screen.findByRole('button', { name: 'Save photo and continue' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    const stored = db.require('members', DEMO_USER_IDS.chapter_secretary, 'member').avatarUrl;
    expect(stored).toBe(CLEAN);
    expect(stored).not.toContain(GPS_MARKER);
    expect(atob(stored!.split(',')[1] ?? '')).not.toContain('GPS');
  });

  it('skips with one press and refuses a file that is not an image', async () => {
    const onLater = vi.fn();
    const { user } = renderWithProviders(
      <PhotoStep onDone={vi.fn()} onLater={onLater} deps={deps} />,
      {
        persona: 'chapter_secretary',
      },
    );
    expect(screen.getByRole('button', { name: 'Save photo and continue' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Choose a photo', { selector: 'input' }), {
      target: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(onLater).toHaveBeenCalledOnce();
  });
});
