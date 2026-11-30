import { ArrowDownIcon, ArrowUpIcon, ImagePlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useFieldArray, type Control } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { TextField } from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { LIMITS } from '@/domain/schemas/common';
import { createId } from '@/lib/ids';
import { PHOTO_ACCEPT, PhotoError, preparePhoto } from '@/lib/images';

import type { PostFormValues } from '../postForm';

type PhotoAction = 'earlier' | 'later';

/** Where keyboard focus goes after the list changes: a control of one photo, or "Add photos". */
type FocusTarget = { photoId: string; action: PhotoAction | 'first' } | { photoId: null };

/**
 * Photos of a post: add (downscaled in the browser), describe in both languages, reorder and
 * remove. Every control names the photo it acts on ("Remove photo 2") and each photo's controls
 * form a group named after it, so screen reader users know which one they are changing. After a
 * move or remove, focus stays on a sensible control and the change is announced.
 */
export function PhotoPicker({
  control,
  disabled = false,
}: {
  control: Control<PostFormValues>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const idPrefix = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [adding, setAdding] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const { fields, append, remove, move } = useFieldArray({ control, name: 'photos' });
  const room = LIMITS.photos - fields.length;

  // Moving re-inserts the focused <li> (or disables the button just used) and removing unmounts
  // it; either way the browser drops focus to <body>. Put it back once the new order is rendered.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    if (target.photoId === null) {
      addButtonRef.current?.focus();
      return;
    }
    const item = itemRefs.current.get(target.photoId);
    const selector =
      target.action === 'first' ? 'input, button' : `[data-photo-action="${target.action}"]`;
    item?.querySelector<HTMLElement>(selector)?.focus();
  }, [fields]);

  const movePhoto = (index: number, to: number) => {
    const photo = fields[index];
    if (!photo) return;
    const action: PhotoAction = to < index ? 'earlier' : 'later';
    // At either end the same button becomes disabled, so focus its sibling instead.
    const stillEnabled = action === 'earlier' ? to > 0 : to < fields.length - 1;
    const sibling: PhotoAction = action === 'earlier' ? 'later' : 'earlier';
    pendingFocus.current = { photoId: photo.id, action: stillEnabled ? action : sibling };
    move(index, to);
    setAnnouncement(t('content.editor.photos.moved', { from: index + 1, to: to + 1 }));
  };

  const removePhoto = (index: number) => {
    const neighbour = fields[index + 1] ?? fields[index - 1];
    pendingFocus.current = neighbour
      ? { photoId: neighbour.id, action: 'first' }
      : { photoId: null };
    remove(index);
    setAnnouncement(t('content.editor.photos.removed', { index: index + 1 }));
  };

  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    if (files.length > room) toast.warning(t('content.editor.photos.tooMany', { count: room }));
    setAdding(true);
    try {
      for (const file of files.slice(0, room)) {
        try {
          const photo = await preparePhoto(file);
          append({ id: createId('photo'), ...photo, alt: { en: '', bg: '' } });
        } catch (error) {
          const reason = error instanceof PhotoError ? error.reason : 'decode';
          toast.error(t(`content.editor.photos.errors.${reason}`, { name: file.name }));
        }
      }
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        {t('content.editor.photos.description', { count: LIMITS.photos })}
      </p>
      <InfoNotice tone="neutral">{t('content.editor.photos.consent')}</InfoNotice>

      {fields.length > 0 ? (
        <ol className="flex flex-col gap-4">
          {fields.map((field, index) => {
            const number = index + 1;
            const captionId = `${idPrefix}-photo-${field.id}`;
            return (
              <li
                key={field.id}
                ref={(node) => {
                  if (node) itemRefs.current.set(field.id, node);
                  else itemRefs.current.delete(field.id);
                }}
              >
                <div
                  role="group"
                  aria-labelledby={captionId}
                  className="grid gap-4 rounded-lg border bg-card p-3 sm:grid-cols-[10rem_1fr] sm:p-4"
                >
                  <figure className="flex flex-col gap-2">
                    <img
                      src={field.src}
                      alt=""
                      width={field.width}
                      height={field.height}
                      className="aspect-[4/3] w-full rounded-md bg-muted object-cover"
                    />
                    <figcaption id={captionId} className="text-sm font-bold">
                      {t('content.editor.photos.photoLabel', { index: number })}
                    </figcaption>
                  </figure>
                  <div className="flex min-w-0 flex-col gap-3">
                    <TextField
                      control={control}
                      name={`photos.${index}.alt.en`}
                      label={t('content.editor.photos.altLabelEn', { index: number })}
                      description={t('content.editor.photos.altHint')}
                      disabled={disabled}
                      inputProps={{ lang: 'en', maxLength: LIMITS.photoAlt }}
                    />
                    <TextField
                      control={control}
                      name={`photos.${index}.alt.bg`}
                      label={t('content.editor.photos.altLabelBg', { index: number })}
                      disabled={disabled}
                      inputProps={{ lang: 'bg', maxLength: LIMITS.photoAlt }}
                    />
                    {disabled ? null : (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={index === 0}
                          data-photo-action="earlier"
                          onClick={() => movePhoto(index, index - 1)}
                          aria-label={t('content.editor.photos.moveEarlier', { index: number })}
                        >
                          <ArrowUpIcon aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={index === fields.length - 1}
                          data-photo-action="later"
                          onClick={() => movePhoto(index, index + 1)}
                          aria-label={t('content.editor.photos.moveLater', { index: number })}
                        >
                          <ArrowDownIcon aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removePhoto(index)}
                          aria-label={t('content.editor.photos.remove', { index: number })}
                        >
                          <Trash2Icon aria-hidden="true" />
                          {t('common.actions.remove')}
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {disabled ? null : room > 0 ? (
        <div>
          <input
            ref={inputRef}
            type="file"
            accept={PHOTO_ACCEPT.join(',')}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="photo-input"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void addFiles(files);
            }}
          />
          <Button
            ref={addButtonRef}
            type="button"
            variant="outline"
            disabled={adding}
            onClick={() => inputRef.current?.click()}
          >
            {adding ? <Spinner aria-hidden="true" /> : <ImagePlusIcon aria-hidden="true" />}
            {adding ? t('content.editor.photos.adding') : t('content.editor.photos.add')}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('content.editor.photos.limitReached', { count: LIMITS.photos })}
        </p>
      )}
    </div>
  );
}
