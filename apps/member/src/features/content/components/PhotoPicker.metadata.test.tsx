import { useForm, useWatch } from 'react-hook-form';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Form } from '@/components/ui/form';
import { containsMetadata } from '@/lib/imageScrub.sniff';
import { renderWithProviders, screen } from '@/test';
import {
  FICTIONAL_CAMERA_MAKE,
  blobBytes,
  dataUrlBytes,
  includesText,
} from '@/test/fixtures/binary';
import { installBitmapShim, installCanvasShim } from '@/test/fixtures/canvasShim';
import { jpegFile } from '@/test/fixtures/jpegWithExif';

import { emptyPostForm, type PostFormValues } from '../postForm';
import { PhotoPicker } from './PhotoPicker';

/** The picker inside a post form; the stored photos are written out for the test to read. */
function Harness({ onPhotos }: { onPhotos: (photos: PostFormValues['photos']) => void }) {
  const form = useForm<PostFormValues>({
    defaultValues: emptyPostForm({ scope: 'national', chapterIds: [], visibility: 'all_members' }),
  });
  const photos = useWatch({ control: form.control, name: 'photos' });
  onPhotos(photos);
  return (
    <Form {...form}>
      <PhotoPicker control={form.control} />
    </Form>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PhotoPicker metadata', () => {
  it('stores a photo with no EXIF, GPS, XMP or camera name when the picked file has them', async () => {
    const file = jpegFile({ width: 1200, height: 900 }, 'IMG_0001.jpg');
    expect(containsMetadata(await blobBytes(file))).toEqual({ exif: true, gps: true, xmp: true });
    installBitmapShim({ width: 1200, height: 900 });
    installCanvasShim();
    let stored: PostFormValues['photos'] = [];
    const { user } = renderWithProviders(<Harness onPhotos={(photos) => (stored = photos)} />);
    await user.upload(screen.getByTestId('photo-input'), file);
    await vi.waitFor(() => expect(stored).toHaveLength(1));
    const [photo] = stored;
    if (!photo) throw new Error('no photo stored');
    const bytes = dataUrlBytes(photo.src);
    expect(containsMetadata(bytes)).toEqual({ exif: false, gps: false, xmp: false });
    expect(includesText(bytes, FICTIONAL_CAMERA_MAKE)).toBe(false);
  });
});
