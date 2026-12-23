import { describe, expect, it } from 'vitest';

import type { EventPhoto } from '@/domain';
import { axeViolations, renderWithProviders, screen, summarizeViolations, within } from '@/test';

import { EventPhotoGallery } from './EventPhotoGallery';

const PIXEL =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>');

function photos(count: number): EventPhoto[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p-${i + 1}`,
    url: `${PIXEL}#${i + 1}`,
    position: i + 1,
    caption: i === 1 ? { en: 'Second caption', bg: 'Втори надпис' } : { en: '', bg: '' },
  }));
}

function renderGallery(count = 4) {
  return renderWithProviders(<EventPhotoGallery photos={photos(count)} eventTitle="Demo event" />);
}

describe('EventPhotoGallery', () => {
  it('renders nothing without photos', () => {
    renderGallery(0);
    expect(screen.queryByRole('heading', { name: 'Photos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Open photo/ })).not.toBeInTheDocument();
  });

  it('shows a named heading, the count and one button per photo', () => {
    renderGallery(4);
    expect(screen.getByRole('heading', { name: 'Photos', level: 2 })).toBeInTheDocument();
    expect(screen.getByText('4 photos')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Open photo \d of 4$/ })).toHaveLength(4);
  });

  it('opens a full-screen viewer on the chosen photo and moves with the arrow buttons', async () => {
    const { user } = renderGallery(4);
    await user.click(screen.getByRole('button', { name: 'Open photo 2 of 4' }));
    const viewer = await screen.findByRole('dialog', { name: 'Photo 2 of 4' });
    expect(
      within(viewer).getByRole('img', { name: 'Photo 2 of 4: Demo event' }),
    ).toBeInTheDocument();
    expect(within(viewer).getByText('Second caption')).toBeInTheDocument();
    await user.click(within(viewer).getByRole('button', { name: 'Next photo' }));
    expect(screen.getByRole('dialog', { name: 'Photo 3 of 4' })).toBeInTheDocument();
    await user.click(within(viewer).getByRole('button', { name: 'Previous photo' }));
    await user.click(within(viewer).getByRole('button', { name: 'Previous photo' }));
    expect(screen.getByRole('dialog', { name: 'Photo 1 of 4' })).toBeInTheDocument();
  });

  it('wraps around at both ends', async () => {
    const { user } = renderGallery(3);
    await user.click(screen.getByRole('button', { name: 'Open photo 1 of 3' }));
    await user.click(await screen.findByRole('button', { name: 'Previous photo' }));
    expect(screen.getByRole('dialog', { name: 'Photo 3 of 3' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByRole('dialog', { name: 'Photo 1 of 3' })).toBeInTheDocument();
  });

  it('answers the left and right arrow keys, and Escape closes and returns focus to the photo', async () => {
    const { user } = renderGallery(4);
    const opener = screen.getByRole('button', { name: 'Open photo 3 of 4' });
    await user.click(opener);
    await screen.findByRole('dialog', { name: 'Photo 3 of 4' });
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('dialog', { name: 'Photo 4 of 4' })).toBeInTheDocument();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('dialog', { name: 'Photo 2 of 4' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open photo 3 of 4' })).toHaveFocus();
  });

  it('closes with the close button', async () => {
    const { user } = renderGallery(2);
    await user.click(screen.getByRole('button', { name: 'Open photo 1 of 2' }));
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows no arrows for a single photo', async () => {
    const { user } = renderGallery(1);
    await user.click(screen.getByRole('button', { name: 'Open photo 1 of 1' }));
    await screen.findByRole('dialog', { name: 'Photo 1 of 1' });
    expect(screen.queryByRole('button', { name: 'Next photo' })).not.toBeInTheDocument();
  });

  it('has no accessibility violations, closed or open', async () => {
    const { container, user } = renderGallery(3);
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Open photo 1 of 3' }));
    const dialog = await screen.findByRole('dialog');
    expect(summarizeViolations(await axeViolations(dialog))).toEqual([]);
  });
});
