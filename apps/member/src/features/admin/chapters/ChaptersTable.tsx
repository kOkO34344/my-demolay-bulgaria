import { BanIcon, CircleCheckIcon, ExternalLinkIcon, PencilIcon, UsersIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import {
  DataTable,
  DateTime,
  EmptyState,
  StatusBadge,
  type DataTableColumn,
} from '@/components/common';
import { DemoDataBadge } from '@/components/common/Badges';
import { Button } from '@/components/ui/button';
import type { Chapter, ChapterSummary } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

export interface ChapterRow {
  chapter: Chapter;
  summary: ChapterSummary | undefined;
}

export interface ChaptersTableProps {
  rows: ChapterRow[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  /** True when a search or status filter is active (shows the "no results" state). */
  filtersActive: boolean;
  onClearFilters: () => void;
  onEdit: (chapter: Chapter) => void;
  onToggleStatus: (chapter: Chapter) => void;
}

/** Where "Open chapter page" leads (the chapter page reads `?c=`). */
function chapterPageLink(chapterId: string): string {
  return `${paths.chapter()}?${new URLSearchParams({ c: chapterId }).toString()}`;
}

/** The chapters table (cards on phones): one row per chapter with its summary figures. */
export function ChaptersTable({
  rows,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  onEdit,
  onToggleStatus,
}: ChaptersTableProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const policy = usePolicy();
  const canOpenChapter = policy.canAccessRoute('chapter');
  const canOpenRoster = policy.canAccessRoute('members');

  const columns = useMemo<DataTableColumn<ChapterRow>[]>(() => {
    const figure = (value: number | null | undefined) =>
      value === null || value === undefined ? (
        <span className="text-muted-foreground">
          <span aria-hidden="true">–</span>
          <span className="sr-only">{t('adminChapters.notAvailable')}</span>
        </span>
      ) : (
        value
      );
    return [
      {
        id: 'name',
        header: t('adminChapters.columns.name'),
        mobile: 'title',
        sortValue: (row) => text(row.chapter.name),
        cell: (row) => (
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium">{text(row.chapter.name)}</span>
            {row.chapter.isFictional ? <DemoDataBadge /> : null}
          </span>
        ),
      },
      {
        id: 'city',
        header: t('adminChapters.columns.city'),
        sortValue: (row) => text(row.chapter.city),
        cell: (row) => text(row.chapter.city),
      },
      {
        id: 'slug',
        header: t('adminChapters.columns.slug'),
        cell: (row) => <code className="text-xs break-all">{row.chapter.slug}</code>,
      },
      {
        id: 'status',
        header: t('adminChapters.columns.status'),
        cell: (row) => <StatusBadge kind="chapter" status={row.chapter.status} />,
      },
      {
        id: 'members',
        header: t('adminChapters.columns.members'),
        align: 'end',
        sortValue: (row) => row.summary?.memberCount,
        cell: (row) => figure(row.summary?.memberCount),
      },
      {
        id: 'activeMembers',
        header: t('adminChapters.columns.activeMembers'),
        align: 'end',
        sortValue: (row) => row.summary?.activeMemberCount,
        cell: (row) => figure(row.summary?.activeMemberCount),
      },
      {
        id: 'leaders',
        header: t('adminChapters.columns.leaders'),
        align: 'end',
        cell: (row) => figure(row.summary?.leaderCount),
      },
      {
        id: 'upcomingEvents',
        header: t('adminChapters.columns.upcomingEvents'),
        align: 'end',
        cell: (row) => figure(row.summary?.upcomingEventCount),
      },
      {
        id: 'pendingApprovals',
        header: t('adminChapters.columns.pendingApprovals'),
        align: 'end',
        cell: (row) => figure(row.summary?.pendingApprovalCount),
      },
      {
        id: 'lastActivity',
        header: t('adminChapters.columns.lastActivity'),
        sortValue: (row) => row.summary?.lastActivityAt,
        cell: (row) =>
          row.summary === undefined ? (
            figure(null)
          ) : row.summary.lastActivityAt ? (
            <DateTime value={row.summary.lastActivityAt} format="relative" />
          ) : (
            <span className="text-muted-foreground">{t('adminChapters.noActivity')}</span>
          ),
      },
      {
        id: 'actions',
        header: t('adminChapters.columns.actions'),
        hideHeader: true,
        mobile: 'full',
        interactive: true,
        cell: (row) => {
          const name = text(row.chapter.name);
          const canUpdate = policy.canUpdateChapter(row.chapter.id);
          const active = row.chapter.status === 'active';
          return (
            <div className="flex flex-wrap items-center gap-2">
              {canUpdate ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onEdit(row.chapter)}
                    aria-label={t('adminChapters.actions.edit', { name })}
                  >
                    <PencilIcon aria-hidden="true" />
                    {t('common.actions.edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onToggleStatus(row.chapter)}
                    aria-label={t(
                      active
                        ? 'adminChapters.actions.deactivate'
                        : 'adminChapters.actions.activate',
                      { name },
                    )}
                  >
                    {active ? (
                      <BanIcon aria-hidden="true" />
                    ) : (
                      <CircleCheckIcon aria-hidden="true" />
                    )}
                    {t(active ? 'common.actions.deactivate' : 'common.actions.activate')}
                  </Button>
                </>
              ) : null}
              {canOpenChapter ? (
                <Button asChild variant="ghost" size="sm">
                  <Link
                    to={chapterPageLink(row.chapter.id)}
                    aria-label={t('adminChapters.actions.openChapter', { name })}
                  >
                    <ExternalLinkIcon aria-hidden="true" />
                    {t('common.actions.open')}
                  </Link>
                </Button>
              ) : null}
              {canOpenRoster ? (
                <Button asChild variant="ghost" size="sm">
                  <Link
                    to={paths.members()}
                    aria-label={t('adminChapters.actions.openRoster', { name })}
                  >
                    <UsersIcon aria-hidden="true" />
                    {t('common.labels.members')}
                  </Link>
                </Button>
              ) : null}
            </div>
          );
        },
      },
    ];
  }, [t, text, policy, canOpenChapter, canOpenRoster, onEdit, onToggleStatus]);

  const empty = filtersActive ? (
    <EmptyState
      title={t('common.states.noResultsTitle')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      title={t('adminChapters.empty.title')}
      description={t('adminChapters.empty.description')}
    />
  );

  return (
    <DataTable
      caption={t('adminChapters.caption')}
      data={rows}
      columns={columns}
      getRowId={(row) => row.chapter.id}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
    />
  );
}
