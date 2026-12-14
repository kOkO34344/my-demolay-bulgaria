import { LanguagesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  StatusBadge,
  useChapterName,
  type DataTableColumn,
} from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { LOCALES, type TranslationTask, type TranslationTaskPage } from '@/domain';
import { labelKeys, localize, useLocale } from '@/i18n/public';

import { TRANSLATIONS_PAGE_SIZE } from './translationView';

export interface TranslationQueueProps {
  page: TranslationTaskPage | undefined;
  /** 1-based page shown. */
  pageNumber: number;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onPageChange: (page: number) => void;
  onOpen: (task: TranslationTask) => void;
}

/** The queue table (cards on phones): one row per item, opening the editor. */
export function TranslationQueue({
  page,
  pageNumber,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onPageChange,
  onOpen,
}: TranslationQueueProps) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const chapterName = useChapterName();

  const titleOf = (task: TranslationTask) => localize<string>(task.title, lang);

  const columns: DataTableColumn<TranslationTask>[] = [
    {
      id: 'title',
      header: t('adminTranslations.table.title'),
      mobile: 'title',
      cell: (task) => {
        const title = titleOf(task);
        return (
          <span lang={title.lang} className="line-clamp-2 font-medium">
            {title.value ?? task.entityId}
          </span>
        );
      },
    },
    {
      id: 'type',
      header: t('adminTranslations.table.type'),
      cell: (task) => <Badge>{t(`adminTranslations.types.${task.entityType}`)}</Badge>,
    },
    {
      id: 'chapter',
      header: t('adminTranslations.table.chapter'),
      cell: (task) =>
        task.chapterId
          ? (chapterName(task.chapterId) ?? task.chapterId)
          : t(labelKeys.scopeLevel('national')),
    },
    ...LOCALES.map(
      (locale) =>
        ({
          id: locale,
          header: t(labelKeys.language(locale)),
          cell: (task: TranslationTask) => (
            <StatusBadge kind="translation" status={task.locales[locale]} />
          ),
        }) satisfies DataTableColumn<TranslationTask>,
    ),
    {
      id: 'updated',
      header: t('adminTranslations.table.updated'),
      cell: (task) => <DateTime value={task.updatedAt} format="relative" />,
    },
  ];

  const empty = filtersActive ? (
    <EmptyState
      icon={LanguagesIcon}
      title={t('adminTranslations.filteredEmpty.title')}
      description={t('adminTranslations.filteredEmpty.description')}
    />
  ) : (
    <EmptyState
      icon={LanguagesIcon}
      title={t('adminTranslations.empty.title')}
      description={t('adminTranslations.empty.description')}
    />
  );

  return (
    <DataTable
      caption={t('adminTranslations.table.caption')}
      data={page?.items}
      columns={columns}
      getRowId={(task) => task.id}
      getRowLabel={(task) => titleOf(task).value ?? task.entityId}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
      onRowClick={onOpen}
      pagination={
        page
          ? {
              page: pageNumber,
              pageSize: TRANSLATIONS_PAGE_SIZE,
              total: page.total,
              onPageChange,
            }
          : undefined
      }
    />
  );
}
