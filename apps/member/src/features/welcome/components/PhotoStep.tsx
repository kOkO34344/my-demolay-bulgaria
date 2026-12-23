import { ImageIcon, Trash2Icon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { UserAvatar } from '@/components/common';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useCurrentMember, useUpdateOwnProfile } from '@/data/hooks';
import { AvatarError, prepareAvatar, type AvatarDeps } from '@/features/profile/lib/avatar';

/**
 * Step 3: an optional profile photo, for every account type. The picker is the profile's own:
 * `prepareAvatar` crops, resizes and re-encodes through a canvas, which drops EXIF and GPS data
 * before anything is stored. Skipping is one tap.
 */
export function PhotoStep({
  onDone,
  onLater,
  deps,
}: {
  onDone: () => void;
  onLater: () => void;
  /** Image decoding, replaceable in tests. */
  deps?: AvatarDeps;
}) {
  const { t } = useTranslation();
  const { data: member } = useCurrentMember();
  const update = useUpdateOwnProfile();
  const fileInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const onPick = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    try {
      setPhoto(await prepareAvatar(file, deps));
    } catch (caught) {
      const kind = caught instanceof AvatarError ? caught.problem : 'decode';
      setProblem(t(`profile.personal.avatar.errors.${kind}`));
    } finally {
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const save = async () => {
    if (!photo) return;
    setProblem(null);
    try {
      await update.mutateAsync({ avatarUrl: photo });
      onDone();
    } catch (caught) {
      const { key, params } = errorMessageKey(caught);
      setProblem(t(key, params));
    }
  };

  const shown = photo ?? member?.avatarUrl ?? null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t('welcome.photo.intro')}</p>
      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar
          name={member?.displayName ?? { en: '', bg: '' }}
          seed={member?.userId ?? 'welcome'}
          src={shown}
          size="xl"
          decorative={false}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>
            <ImageIcon aria-hidden="true" />
            {shown ? t('profile.personal.avatar.change') : t('profile.personal.avatar.choose')}
          </Button>
          {photo ? (
            <Button type="button" variant="ghost" onClick={() => setPhoto(null)}>
              <Trash2Icon aria-hidden="true" />
              {t('profile.personal.avatar.remove')}
            </Button>
          ) : null}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('profile.personal.avatar.choose')}
          onChange={(event) => void onPick(event.target.files?.[0])}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t('profile.personal.avatar.note')}</p>
      <div role="status" aria-live="polite" className="text-sm">
        {photo ? t('profile.personal.avatar.preview') : null}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!photo || update.isPending} onClick={() => void save()}>
          {update.isPending ? <Spinner /> : null}
          {t('welcome.photo.save')}
        </Button>
        <Button type="button" variant="ghost" onClick={onLater}>
          {t('welcome.actions.later')}
        </Button>
      </div>
    </div>
  );
}
