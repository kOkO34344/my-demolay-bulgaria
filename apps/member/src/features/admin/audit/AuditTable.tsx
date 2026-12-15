import { ScrollTextIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  useChapterName,
  type DataTableColumn,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import type { Paginated } from '@/domain';
import { useLocale, useLocalized } from '@/i18n/public';

import {
  auditActionLabel,
  auditEntityLabel,
  renderAuditSummary,
  shortId,
  type AuditEntryLike,
} from './auditView';

export interface AuditTableProps {
  page: Paginated<AuditEntryLike> | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  onPageChange: (page: number) => void;
  onOpen: (entryId: string) => void;
  onFilterActor: (actorId: string) => void;
}

/** The audit table (cards on phones). A row opens the drawer; the actor name filters by actor. */
export function AuditTable({
  page,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  onPageChange,
  onOpen,
  onFilterActor,
}: AuditTableProps) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { text } = useLocalized();
  const chapterName = useChapterName();

  const columns: DataTableColumn<AuditEntryLike>[] = [
    {
      id: 'time',
      header: t('adminAudit.table.time'),
      mobile: 'title',
      cell: (row) => <DateTime value={row.at} format="dateTime" />,
    },
    {
      id: 'actor',
      header: t('adminAudit.table.actor'),
      interactive: true,
      cell: (row) =>
        row.actor ? (
          <Button
            variant="link"
            className="h-auto p-0 text-left whitespace-normal"
            aria-label={t('adminAudit.table.filterByActor', {
              name: text(row.actor.displayName),
            })}
            onClick={() => row.actor && onFilterActor(row.actor.id)}
          >
            {text(row.actor.displayName)}
          </Button>
        ) : (
          <span className="text-muted-foreground">{t('adminAudit.system')}</span>
        ),
    },
    {
      id: 'action',
      header: t('adminAudit.table.action'),
      cell: (row) => auditActionLabel(row.action, t),
    },
    {
      id: 'summary',
      header: t('adminAudit.table.summary'),
      cell: (row) => renderAuditSummary(row.summary, t, lang),
    },
    {
      id: 'entity',
      header: t('adminAudit.table.entity'),
      cell: (row) => (
        <span className="flex flex-col">
          <span>{auditEntityLabel(row.entityType, t)}</span>
          {row.entityId ? (
            <span className="text-xs text-muted-foreground" title={row.entityId}>
              {shortId(row.entityId)}
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'chapter',
      header: t('adminAudit.table.chapter'),
      cell: (row) =>
        row.chapterId
          ? (chapterName(row.chapterId) ?? row.chapterId)
          : t('adminAudit.filters.national'),
    },
  ];

  const empty = filtersActive ? (
    <EmptyState
      icon={ScrollTextIcon}
      title={t('adminAudit.states.filteredTitle')}
      description={t('adminAudit.states.filteredDescription')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      icon={ScrollTextIcon}
      title={t('adminAudit.states.emptyTitle')}
      description={t('adminAudit.states.emptyDescription')}
    />
  );

  return (
    <DataTable
      caption={t('adminAudit.table.caption')}
      data={page?.items}
      columns={columns}
      getRowId={(row) => row.id}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
      onRowClick={(row) => onOpen(row.id)}
      pagination={
        page
          ? { page: page.page, pageSize: page.pageSize, total: page.total, onPageChange }
          : undefined
      }
    />
  );
}
