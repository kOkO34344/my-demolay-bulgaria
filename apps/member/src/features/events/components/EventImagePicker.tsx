import { ImagePlusIcon, Trash2Icon } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { InfoNotice } from '@/components/common/InfoNotice';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { PHOTO_ACCEPT, PhotoError, preparePhoto } from '@/lib/images';

/**
 * The optional, decorative event image: pick a JPEG, PNG or WebP (resized in the browser), see a
 * preview, remove it. There is no alt text because the image is decorative (`alt=""`). The image
 * is saved after the event exists, so choosing one never blocks saving the text.
 */
export function EventImagePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string | null;
  onChange: (src: string | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [working, setWorking] = useState(false);

  /** Give the focus back to the add button, but only if it was dropped; never take it from a field outside the picker. */
  const restoreFocus = () => {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || rootRef.current?.contains(active)) {
        addRef.current?.focus();
      }
    });
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    try {
      const photo = await preparePhoto(file);
      onChange(photo.src);
    } catch (error) {
      const reason = error instanceof PhotoError ? error.reason : 'decode';
      toast.error(t(`eventEditor.image.errors.${reason}`, { name: file.name }));
    } finally {
      setWorking(false);
      // The button was disabled while the picture was prepared, which drops the focus.
      restoreFocus();
    }
  };

  return (
    <div ref={rootRef} className="flex flex-col gap-4">
      <p id={hintId} className="text-sm text-muted-foreground">
        {t('eventEditor.image.hint')}
      </p>
      <InfoNotice tone="neutral">{t('eventEditor.image.consent')}</InfoNotice>
      {value ? (
        <img
          src={value}
          alt=""
          className="aspect-[16/9] w-full max-w-xl rounded-lg bg-muted object-cover"
        />
      ) : null}
      {disabled ? null : (
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept={PHOTO_ACCEPT.join(',')}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="event-image-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              void pick(file);
            }}
          />
          <Button
            ref={addRef}
            type="button"
            variant="outline"
            disabled={working}
            aria-describedby={hintId}
            onClick={() => inputRef.current?.click()}
          >
            {working ? <Spinner aria-hidden="true" /> : <ImagePlusIcon aria-hidden="true" />}
            {value ? t('eventEditor.image.replace') : t('eventEditor.image.add')}
          </Button>
          {value ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                onChange(null);
                restoreFocus();
              }}
            >
              <Trash2Icon aria-hidden="true" />
              {t('eventEditor.image.remove')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}
