import { fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type * as Images from '@/lib/images';
import { axeViolations, renderWithProviders, screen, summarizeViolations } from '@/test';

import { AddNoteForm } from './AddNoteForm';
import { EventImagePicker } from './EventImagePicker';

vi.mock('@/lib/images', async (importOriginal) => {
  const original = await importOriginal<typeof Images>();
  return {
    ...original,
    preparePhoto: vi.fn((file: File) =>
      file.type !== 'image/png'
        ? Promise.reject(new original.PhotoError('type'))
        : Promise.resolve({ src: 'data:image/png;base64,iVBORw0KGgo=', width: 1, height: 1 }),
    ),
  };
});

function Picker() {
  const [value, setValue] = useState<string | null>(null);
  return <EventImagePicker value={value} onChange={setValue} />;
}

describe('AddNoteForm', () => {
  it('asks for text before sending and has no axe violations', async () => {
    const { user, container } = renderWithProviders(<AddNoteForm eventId="ev-ch1-installation" />, {
      persona: 'chapter_chairman',
    });
    await user.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This field is required.');
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
  });

  it('limits a note to 2000 characters', () => {
    renderWithProviders(<AddNoteForm eventId="ev-ch1-installation" />, {
      persona: 'chapter_chairman',
    });
    expect(screen.getByRole('textbox', { name: 'Organizer note' })).toHaveAttribute(
      'maxlength',
      '2000',
    );
  });
});

describe('EventImagePicker', () => {
  it('previews a picked image with empty alt text and removes it, returning focus to Add', async () => {
    const { user, container } = renderWithProviders(<Picker />, {});
    await user.upload(
      screen.getByTestId('event-image-input'),
      new File(['x'], 'a.png', { type: 'image/png' }),
    );
    await vi.waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    expect(container.querySelector('img')).toHaveAttribute('alt', '');
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Replace the image' })).toHaveFocus(),
    );
    expect(summarizeViolations(await axeViolations(container))).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove the image' }));
    expect(container.querySelector('img')).toBeNull();
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: 'Add an image' })).toHaveFocus(),
    );
  });

  it('does not take the focus from a field outside the picker after the image is ready', async () => {
    // Hold the animation frame so the test decides when the deferred focus runs.
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const { user, container } = renderWithProviders(
      <>
        <input aria-label="Other field" />
        <Picker />
      </>,
      {},
    );
    await user.upload(
      screen.getByTestId('event-image-input'),
      new File(['x'], 'a.png', { type: 'image/png' }),
    );
    await vi.waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0));
    const other = screen.getByRole('textbox', { name: 'Other field' });
    await user.click(other);
    frames.splice(0).forEach((callback) => callback(0));
    expect(other).toHaveFocus();
  });

  it('says why an unsupported file is refused', async () => {
    renderWithProviders(<Picker />, {});
    fireEvent.change(screen.getByTestId('event-image-input'), {
      target: { files: [new File(['x'], 'doc.gif', { type: 'image/gif' })] },
    });
    expect(
      await screen.findByText('doc.gif is not a JPEG, PNG or WebP image.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove the image' })).not.toBeInTheDocument();
  });
});
