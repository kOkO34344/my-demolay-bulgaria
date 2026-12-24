import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BookOpenIcon,
  DownloadIcon,
  FileTextIcon,
  PencilIcon,
  ShieldAlertIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { Badge } from '@/components/ui/badge';
import { TranslationFallbackNote } from '@/components/common/PlainTextBody';
import { Button } from '@/components/ui/button';
import { fieldWithFallback } from '@/domain/rules/translations';
import type { Locale, ResourceView } from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { useFormatters, useLocalized } from '@/i18n/public';

export interface ResourceCardProps {
  resource: ResourceView;
  onDownload: (resource: ResourceView) => void;
  onRead: (resource: ResourceView) => void;
  onEdit: (resource: ResourceView) => void;
  onArchive: (resource: ResourceView) => void;
  onRestore: (resource: ResourceView) => void;
  downloading?: boolean;
}

/** Text in the reader's language, or the other language (flagged with `lang`) when untranslated. */
function useFieldText(resource: ResourceView, field: 'title' | 'description') {
  const { lang } = useLocalized();
  const own = resource.translations[lang]?.[field] ?? '';
  const fallback = fieldWithFallback(resource.translations, field);
  const other: Locale = lang === 'en' ? 'bg' : 'en';
  return own
    ? { value: own, lang }
    : { value: fallback[lang], lang: fallback[lang] ? other : lang };
}

/**
 * A resource in the library: title, description, facts and the actions the reader may use. The
 * uploader is a display name only (no avatar, no email, no link to a profile).
 */
export function ResourceCard({
  resource,
  onDownload,
  onRead,
  onEdit,
  onArchive,
  onRestore,
  downloading = false,
}: ResourceCardProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const fmt = useFormatters();
  const policy = usePolicy();
  const title = useFieldText(resource, 'title');
  const description = useFieldText(resource, 'description');

  const { lang } = useLocalized();
  const fallbackLang =
    (title.value && title.lang !== lang ? title.lang : null) ??
    (description.value && description.lang !== lang ? description.lang : null);
  const archived = resource.status === 'archived';
  const canEdit = policy.canManageResource(resource, 'update');
  const canArchive = policy.canManageResource(resource, 'archive');
  const needsReview =
    canEdit && (Object.values(resource.translationStatus) as string[]).includes('needs_review');
  const size = fmt.fileSize(resource.fileSize);

  return (
    <article className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        {resource.category === 'rituals' ? (
          <Badge variant="gold">
            <ShieldAlertIcon aria-hidden="true" />
            {t('resources.badges.restricted')}
          </Badge>
        ) : null}
        {resource.visibility === 'leadership' ? (
          <Badge variant="info">{t('resources.badges.leadership')}</Badge>
        ) : null}
        {archived ? <Badge variant="neutral">{t('resources.badges.archived')}</Badge> : null}
        {needsReview ? <Badge variant="warning">{t('resources.badges.needsReview')}</Badge> : null}
      </div>

      <div className="flex items-start gap-3">
        <FileTextIcon aria-hidden="true" className="mt-1 size-5 shrink-0 text-muted-foreground" />
        <div className="flex min-w-0 flex-col items-start gap-1">
          <h3 lang={title.lang} className="text-lg leading-snug break-words">
            {title.value}
          </h3>
          {fallbackLang ? <TranslationFallbackNote shownLang={fallbackLang} /> : null}
          {description.value ? (
            <p lang={description.lang} className="text-sm text-muted-foreground">
              {description.value}
            </p>
          ) : null}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-muted-foreground sm:flex sm:flex-wrap">
        <Fact label={t('resources.filters.category')}>
          {t(labelKeys.resourceCategory(resource.category))}
        </Fact>
        <Fact label={t('resources.filters.language')}>
          {t(labelKeys.resourceLanguage(resource.language))}
        </Fact>
        <Fact label={t('resources.filters.scope')}>
          {resource.chapterName ? text(resource.chapterName) : t('resources.card.national')}
        </Fact>
        <Fact label={t('resources.form.version')}>{resource.version}</Fact>
        <Fact label={t('resources.form.file')}>
          {resource.fileType.toUpperCase()}, {size}
        </Fact>
      </dl>

      <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>{t('resources.card.uploadedBy', { name: text(resource.uploader.displayName) })}</span>
        <span>{t('resources.card.updated', { date: fmt.date(resource.updatedAt) })}</span>
        <span>{t('resources.card.downloads', { count: resource.downloadCount })}</span>
      </p>

      <div className="flex flex-wrap gap-2">
        {!archived && resource.fileType === 'pdf' ? (
          <Button
            variant="outline"
            onClick={() => onRead(resource)}
            aria-label={t('resources.card.readLabel', { title: title.value })}
          >
            <BookOpenIcon aria-hidden="true" />
            {t('resources.card.read')}
          </Button>
        ) : null}
        {!archived ? (
          <Button
            variant="outline"
            disabled={downloading}
            onClick={() => onDownload(resource)}
            aria-label={t('resources.card.downloadLabel', {
              title: title.value,
              fileName: resource.fileName,
              size,
            })}
          >
            <DownloadIcon aria-hidden="true" />
            {t('resources.card.download')}
          </Button>
        ) : null}
        {canEdit ? (
          <Button
            variant="outline"
            disabled={archived}
            onClick={() => onEdit(resource)}
            aria-label={t('resources.card.editLabel', { title: title.value })}
          >
            <PencilIcon aria-hidden="true" />
            {t('resources.card.edit')}
          </Button>
        ) : null}
        {canArchive && !archived ? (
          <Button
            variant="outline"
            onClick={() => onArchive(resource)}
            aria-label={t('resources.card.archiveLabel', { title: title.value })}
          >
            <ArchiveIcon aria-hidden="true" />
            {t('resources.card.archive')}
          </Button>
        ) : null}
        {canArchive && archived ? (
          <Button
            variant="outline"
            onClick={() => onRestore(resource)}
            aria-label={t('resources.card.restoreLabel', { title: title.value })}
          >
            <ArchiveRestoreIcon aria-hidden="true" />
            {t('resources.card.restore')}
          </Button>
        ) : null}
      </div>
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col sm:flex-row sm:gap-1">
      <dt className="sr-only sm:not-sr-only sm:after:content-[':']">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}
