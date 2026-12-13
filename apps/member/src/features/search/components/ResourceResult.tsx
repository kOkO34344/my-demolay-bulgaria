import { FileTextIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { fieldWithFallback } from '@/domain/rules/translations';
import type { Locale, ResourceView } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

/**
 * One document result: title, category, language and file type. Opens the library filtered by the
 * title (there is no document detail route); the other language carries its own `lang`.
 */
export function ResourceResult({ resource }: { resource: ResourceView }) {
  const { t } = useTranslation();
  const { lang } = useLocalized();
  const own = resource.translations[lang]?.title ?? '';
  const other: Locale = lang === 'en' ? 'bg' : 'en';
  const title = own
    ? { value: own, lang }
    : { value: fieldWithFallback(resource.translations, 'title')[lang], lang: other };
  return (
    <li className="flex min-w-0 items-start gap-3 px-4 py-3">
      <FileTextIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col gap-1">
        <Link
          to={paths.resources({ q: title.value })}
          lang={title.lang}
          className="w-fit max-w-full rounded-sm font-semibold break-words underline-offset-4 focus-ring hover:underline"
        >
          {title.value}
        </Link>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>
            <span className="sr-only">{t('search.result.category')}: </span>
            {t(labelKeys.resourceCategory(resource.category))}
          </span>
          <span>
            <span className="sr-only">{t('search.result.language')}: </span>
            {t(labelKeys.resourceLanguage(resource.language))}
          </span>
          <span>
            <span className="sr-only">{t('search.result.fileType')}: </span>
            {resource.fileType.toUpperCase()}
          </span>
        </p>
      </div>
    </li>
  );
}
