import { UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  DateTime,
  EmptyState,
  RoleBadge,
  StatusBadge,
  UserAvatar,
  useChapterName,
  type DataTableColumn,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import type { MemberSummary, Paginated } from '@/domain';
import { useLocalized } from '@/i18n/public';

export interface MemberRosterProps {
  page: Paginated<MemberSummary> | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  filtersActive: boolean;
  onClearFilters: () => void;
  /** Chapter column only for viewers who manage several chapters. */
  showChapter: boolean;
  onPageChange: (page: number) => void;
  onOpen: (userId: string) => void;
}

/** The roster table (cards on phones): one row per person, opening the member drawer. */
export function MemberRoster({
  page,
  isLoading,
  error,
  onRetry,
  filtersActive,
  onClearFilters,
  showChapter,
  onPageChange,
  onOpen,
}: MemberRosterProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const chapterName = useChapterName();

  const columns: DataTableColumn<MemberSummary>[] = [
    {
      id: 'name',
      header: t('members.table.name'),
      mobile: 'title',
      sortValue: (row) => text(row.displayName),
      cell: (row) => (
        <span className="flex min-w-0 items-center gap-3">
          <UserAvatar name={row.displayName} seed={row.userId} src={row.avatarUrl} size="sm" />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium max-md:wrap-anywhere max-md:whitespace-normal">
              {text(row.displayName)}
            </span>
            {row.importedPosition ? (
              <span className="truncate text-xs text-muted-foreground">
                {text(row.importedPosition.title)}
              </span>
            ) : null}
          </span>
        </span>
      ),
    },
    {
      id: 'status',
      header: t('members.table.status'),
      sortValue: (row) => row.status,
      cell: (row) => <StatusBadge kind="account" status={row.status} />,
    },
    {
      id: 'role',
      header: t('members.table.role'),
      cell: (row) => {
        const [first, ...rest] = row.roles;
        return (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <RoleBadge role={first?.role ?? null} memberType={row.memberType} />
            {rest.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                {t('members.table.more', { count: rest.length })}
              </span>
            ) : null}
          </span>
        );
      },
    },
    ...(showChapter
      ? [
          {
            id: 'chapter',
            header: t('members.table.chapter'),
            sortValue: (row: MemberSummary) => chapterName(row.chapterId),
            cell: (row: MemberSummary) => chapterName(row.chapterId),
          } satisfies DataTableColumn<MemberSummary>,
        ]
      : []),
    {
      id: 'lastSignIn',
      header: t('members.table.lastSignIn'),
      sortValue: (row) => row.lastLoginAt,
      cell: (row) =>
        row.lastLoginAt ? (
          <DateTime value={row.lastLoginAt} format="date" />
        ) : (
          <span className="text-muted-foreground">{t('members.account.lastLoginNone')}</span>
        ),
    },
    {
      id: 'joined',
      header: t('members.table.joined'),
      sortValue: (row) => row.joinedAt,
      // A pending account has not joined yet: SQL leaves `joined_at` empty until it is approved.
      cell: (row) =>
        (row.joinedAt as string | null) ? (
          <DateTime value={`${row.joinedAt}T12:00:00.000Z`} format="date" />
        ) : null,
    },
  ];

  const empty = filtersActive ? (
    <EmptyState
      icon={UsersIcon}
      title={t('members.filteredEmpty.title')}
      description={t('members.filteredEmpty.description')}
      action={
        <Button variant="outline" onClick={onClearFilters}>
          {t('common.actions.clearFilters')}
        </Button>
      }
    />
  ) : (
    <EmptyState
      icon={UsersIcon}
      title={t('members.empty.title')}
      description={t('members.empty.description')}
    />
  );

  return (
    <DataTable
      caption={t('members.table.caption')}
      data={page?.items}
      columns={columns}
      getRowId={(row) => row.userId}
      getRowLabel={(row) => text(row.displayName)}
      isLoading={isLoading}
      error={error}
      onRetry={onRetry}
      emptyState={empty}
      onRowClick={(row) => onOpen(row.userId)}
      pagination={
        page
          ? { page: page.page, pageSize: page.pageSize, total: page.total, onPageChange }
          : undefined
      }
    />
  );
}
