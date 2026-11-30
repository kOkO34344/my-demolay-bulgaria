import type { Locale, PostPhoto } from '@/domain';
import { useLocalized } from '@/i18n/public';

/** A photo's description in the reader's language, or the other one (with its `lang`). */
export function usePhotoAlt(): (photo: PostPhoto) => { alt: string; lang: Locale } {
  const { lang } = useLocalized();
  return (photo) => {
    const other: Locale = lang === 'en' ? 'bg' : 'en';
    return photo.alt[lang]
      ? { alt: photo.alt[lang], lang }
      : { alt: photo.alt[other], lang: other };
  };
}
