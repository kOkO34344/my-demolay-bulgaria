import { ShieldCheckIcon, UsersIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import {
  DataTable,
  DateTime,
  EmptyState,
  FilterSelect,
  RoleBadge,
  SearchInput,
  StatusBadge,
  UserAvatar,
  useChapterName,
  type DataTableColumn,
  type FilterOption,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { useChapters, useMembers } from '@/data/hooks';
import { ACCOUNT_STATUSES, MEMBER_TYPES, type MemberSummary } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { AdminListShell } from './AdminListShell';
import {
  DEFAULT_ADMIN_MEMBERS_STATE,
  hasAdminMembersFilters,
  parseAdminMembers,
  serializeAdminMembers,
  toAdminMembersQuery,
  type AdminMembersState,
} from './listQuery';

/** One status count for the summary strip (a one-row query: only its `total` is used). */
function StatusCount({
  status,
  chapter,
}: {
  status: AdminMembersState['status'];
  chapter: string;
}) {
  const { t } = useTranslation();
  const query = useMembers({
    page: 1,
    pageSize: 1,
    ...(status !== 'all' ? { status } : {}),
    ...(chapter !== 'all' ? { chapterId: chapter } : {}),
  });
  return (
    <li className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
      <span className="text-muted-foreground">
        {status === 'all'
          ? t('adminLists.members.summary.all')
          : t(labelKeys.accountStatus(status))}
      </span>
      <span className="font-bold">{query.data ? query.data.total : '–'}</span>
    </li>
  );
}

/**
 * Members of every chapter for system administrators. Rows link to the member drawer on /members
 * (no status actions here); filters and the page live in the URL.
 */
export function AdminMembersList() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const policy = usePolicy();
  const chapterName = useChapterName();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseAdminMembers(params), [params]);
  const members = useMembers(toAdminMembersQuery(state));
  const chapters = useChapters();
  const canOpen = policy.canAccessRoute('members');
  const canVerify = policy.canAccessRoute('verification');
  const pending = useMembers({ page: 1, pageSize: 1, status: 'pending' }, { enabled: canVerify });

  const update = (patch: Partial<AdminMembersState>, replace = false) =>
    setParams(serializeAdminMembers({ ...state, ...patch }), { replace });
  const change = (patch: Partial<AdminMembersState>) => update({ ...patch, page: 1 });
  const clear = () =>
    setParams(serializeAdminMembers(DEFAULT_ADMIN_MEMBERS_STATE), { replace: true });
  const filtersActive = hasAdminMembersFilters(state);

  const statusOptions: FilterOption<AdminMembersState['status']>[] = [
    { value: 'all', label: t('adminLists.members.filters.allStatuses') },
    ...ACCOUNT_STATUSES.map((status) => ({
      value: status,
      label: t(labelKeys.accountStatus(status)),
    })),
  ];
  const typeOptions: FilterOption<AdminMembersState['memberType']>[] = [
    { value: 'all', label: t('adminLists.members.filters.allTypes') },
    ...MEMBER_TYPES.map((type) => ({ value: type, label: t(labelKeys.memberType(type)) })),
  ];
  const chapterOptions: FilterOption<string>[] = [
    { value: 'all', label: t('adminLists.filters.allChapters') },
    ...(chapters.data ?? []).map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
  ];

  const columns: DataTableColumn<MemberSummary>[] = [
    {
      id: 'name',
      header: t('adminLists.members.table.name'),
      mobile: 'title',
      sortValue: (row) => text(row.displayName),
      cell: (row) => {
        const name = text(row.displayName);
        return (
          <span className="flex min-w-0 items-center gap-3">
            <UserAvatar name={row.displayName} seed={row.userId} src={row.avatarUrl} size="sm" />
            <span className="flex min-w-0 flex-col">
              {canOpen ? (
                <Link
                  to={paths.members({ member: row.userId })}
                  className="touch-hitbox truncate font-medium underline-offset-4 hover:underline"
                >
                  {name}
                </Link>
              ) : (
                <span className="truncate font-medium">{name}</span>
              )}
              {row.importedPosition ? (
                <span className="truncate text-xs text-muted-foreground">
                  {text(row.importedPosition.title)}
                </span>
              ) : null}
            </span>
          </span>
        );
      },
    },
    {
      id: 'chapter',
      header: t('adminLists.table.chapter'),
      sortValue: (row) => chapterName(row.chapterId),
      cell: (row) => chapterName(row.chapterId),
    },
    {
      id: 'memberType',
      header: t('adminLists.members.table.memberType'),
      cell: (row) => t(labelKeys.memberType(row.memberType)),
    },
    {
      id: 'status',
      header: t('adminLists.table.status'),
      sortValue: (row) => row.status,
      cell: (row) => <StatusBadge kind="account" status={row.status} />,
    },
    {
      id: 'role',
      header: t('adminLists.members.table.role'),
      cell: (row) => <RoleBadge role={row.roles[0]?.role ?? null} memberType={row.memberType} />,
    },
    {
      id: 'lastSignIn',
      header: t('adminLists.members.table.lastSignIn'),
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
      header: t('adminLists.members.table.joined'),
      sortValue: (row) => row.joinedAt,
      // A pending account has not joined yet: SQL leaves `joined_at` empty until it is approved.
      cell: (row) =>
        (row.joinedAt as string | null) ? (
          <DateTime value={`${row.joinedAt}T12:00:00.000Z`} format="date" />
        ) : null,
    },
  ];

  const page = members.data;
  return (
    <AdminListShell
      title={t('nav.admin.members')}
      description={t('adminLists.members.description')}
      actions={
        canVerify ? (
          <Button asChild variant="outline">
            <Link to={paths.verification()}>
              <ShieldCheckIcon aria-hidden="true" />
              {t('adminLists.members.pendingVerification', { count: pending.data?.total ?? 0 })}
            </Link>
          </Button>
        ) : null
      }
      filtersLabel={t('adminLists.members.filters.label')}
      filtersActive={filtersActive}
      onClear={clear}
      resultCount={page ? t('adminLists.members.count', { count: page.total }) : ''}
      summary={
        <ul aria-label={t('adminLists.members.summary.label')} className="flex flex-wrap gap-2">
          <StatusCount status="all" chapter={state.chapter} />
          {ACCOUNT_STATUSES.map((status) => (
            <StatusCount key={status} status={status} chapter={state.chapter} />
          ))}
        </ul>
      }
      filters={
        <>
          <SearchInput
            className="sm:col-span-2 lg:col-span-4"
            value={state.q}
            onChange={(q) => change({ q })}
            label={t('adminLists.members.search.label')}
            placeholder={t('adminLists.members.search.placeholder')}
          />
          <FilterSelect
            label={t('adminLists.table.status')}
            value={state.status}
            onValueChange={(status) => change({ status })}
            options={statusOptions}
          />
          <FilterSelect
            label={t('adminLists.members.table.memberType')}
            value={state.memberType}
            onValueChange={(memberType) => change({ memberType })}
            options={typeOptions}
          />
          <FilterSelect
            label={t('adminLists.table.chapter')}
            value={state.chapter}
            onValueChange={(chapter) => change({ chapter })}
            options={chapterOptions}
          />
        </>
      }
    >
      <DataTable
        caption={t('adminLists.members.table.caption')}
        data={page?.items}
        columns={columns}
        getRowId={(row) => row.userId}
        getRowLabel={(row) => text(row.displayName)}
        isLoading={members.isPending}
        error={members.error}
        onRetry={() => void members.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              icon={UsersIcon}
              title={t('common.states.noResultsTitle')}
              description={t('adminLists.filteredEmpty')}
              action={
                <Button variant="outline" onClick={clear}>
                  {t('common.actions.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={UsersIcon}
              title={t('adminLists.members.empty.title')}
              description={t('adminLists.members.empty.description')}
            />
          )
        }
        pagination={
          page
            ? {
                page: page.page,
                pageSize: page.pageSize,
                total: page.total,
                onPageChange: (next) => update({ page: next }),
              }
            : undefined
        }
      />
    </AdminListShell>
  );
}
