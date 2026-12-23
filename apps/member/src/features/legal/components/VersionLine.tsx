import { useTranslation } from 'react-i18next';

import { formatDate } from '@/i18n/format';
import { useLocale } from '@/i18n/public';
import type { Locale } from '@/i18n/config';

export interface VersionLineProps {
  version: string;
  /** ISO date the version comes into force. */
  effective: string;
  /** Language of the line; default the interface language (the document page passes its text's). */
  lang?: Locale;
  className?: string;
}

/** "Version 2027-01, in force from 15 January 2027". */
export function VersionLine({ version, effective, lang, className }: VersionLineProps) {
  const { t } = useTranslation();
  const { lang: appLang } = useLocale();
  const language = lang ?? appLang;
  return (
    <p lang={language} className={className}>
      {t('legal.version.line', {
        lng: language,
        version,
        date: formatDate(effective, language, 'long'),
      })}
    </p>
  );
}
