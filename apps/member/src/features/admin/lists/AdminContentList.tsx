import { FilePenLineIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import {
  AudienceBadge,
  DataTable,
  DateTime,
  EmptyState,
  FilterSelect,
  SearchInput,
  StatusBadge,
  type DataTableColumn,
  type FilterOption,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { useChapters, useManagedPosts } from '@/data/hooks';
import { ANNOUNCEMENT_STATUSES, AUDIENCE_SCOPES, type AnnouncementView } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { AdminListShell } from './AdminListShell';
import {
  DEFAULT_ADMIN_CONTENT_STATE,
  hasAdminContentFilters,
  parseAdminContent,
  serializeAdminContent,
  toAdminContentQuery,
  type AdminContentState,
} from './listQuery';

/** Posts of every chapter and status; titles link to the post editor when the viewer may open it. */
export function AdminContentList() {
  const { t } = useTranslation();
  const { text, pick } = useLocalized();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseAdminContent(params), [params]);
  const posts = useManagedPosts(toAdminContentQuery(state));
  const chapters = useChapters();
  // Authors of the open feed (M2i.6) open only their own posts; this all-chapters list links for officers.
  const isOfficer =
    policy.can('translation.create') || policy.can('post.approve') || policy.can('post.publish');
  const canEdit = isOfficer && policy.canAccessRoute('contentEdit');

  const change = (patch: Partial<AdminContentState>) =>
    setParams(serializeAdminContent({ ...state, ...patch }), { replace: true });
  const clear = () =>
    setParams(serializeAdminContent(DEFAULT_ADMIN_CONTENT_STATE), { replace: true });
  const filtersActive = hasAdminContentFilters(state);

  const statusOptions: FilterOption<AdminContentState['status']>[] = [
    { value: 'all', label: t('adminLists.content.filters.allStatuses') },
    ...ANNOUNCEMENT_STATUSES.map((value) => ({
      value,
      label: t(labelKeys.contentStatus(value)),
    })),
  ];
  const scopeOptions: FilterOption<AdminContentState['scope']>[] = [
    { value: 'all', label: t('adminLists.content.filters.allScopes') },
    ...AUDIENCE_SCOPES.map((value) => ({ value, label: t(labelKeys.audienceScope(value)) })),
  ];
  const chapterOptions: FilterOption<string>[] = [
    { value: 'all', label: t('adminLists.filters.allChapters') },
    ...(chapters.data ?? []).map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
  ];

  const columns: DataTableColumn<AnnouncementView>[] = [
    {
      id: 'title',
      header: t('adminLists.content.table.title'),
      mobile: 'title',
      sortValue: (row) => pick(row.translations).value?.title,
      cell: (row) => {
        const content = pick(row.translations);
        const title = content.value?.title || t('content.card.untitled');
        return canEdit ? (
          <Link
            to={paths.contentEdit(row.id)}
            lang={content.lang}
            className="touch-hitbox font-medium underline-offset-4 hover:underline"
          >
            {title}
          </Link>
        ) : (
          <span lang={content.lang} className="font-medium">
            {title}
          </span>
        );
      },
    },
    {
      id: 'status',
      header: t('adminLists.table.status'),
      sortValue: (row) => row.status,
      cell: (row) => <StatusBadge kind="content" status={row.status} />,
    },
    {
      id: 'audience',
      header: t('adminLists.content.table.audience'),
      cell: (row) => <AudienceBadge audience={row.audience} className="min-w-0 justify-end" />,
    },
    {
      id: 'chapter',
      header: t('adminLists.table.chapter'),
      sortValue: (row) => text(row.chapterName),
      cell: (row) => (row.chapterName ? text(row.chapterName) : t('adminLists.national')),
    },
    {
      id: 'author',
      header: t('adminLists.content.table.author'),
      cell: (row) => text(row.author.displayName),
    },
    {
      id: 'updated',
      header: t('adminLists.content.table.updated'),
      sortValue: (row) => row.updatedAt,
      cell: (row) => <DateTime value={row.updatedAt} format="date" />,
    },
  ];

  return (
    <AdminListShell
      title={t('nav.admin.content')}
      description={t('adminLists.content.description')}
      actions={
        isOfficer && policy.canAccessRoute('content') ? (
          <Button asChild variant="outline">
            <Link to={paths.content()}>{t('adminLists.content.open')}</Link>
          </Button>
        ) : null
      }
      filtersLabel={t('adminLists.content.filters.label')}
      filtersActive={filtersActive}
      onClear={clear}
      resultCount={posts.data ? t('adminLists.content.count', { count: posts.data.length }) : ''}
      filters={
        <>
          <SearchInput
            className="sm:col-span-2 lg:col-span-4"
            value={state.q}
            onChange={(q) => change({ q })}
            label={t('adminLists.content.search.label')}
            placeholder={t('adminLists.content.search.placeholder')}
          />
          <FilterSelect
            label={t('adminLists.table.status')}
            value={state.status}
            onValueChange={(status) => change({ status })}
            options={statusOptions}
          />
          <FilterSelect
            label={t('adminLists.content.table.audience')}
            value={state.scope}
            onValueChange={(scope) => change({ scope })}
            options={scopeOptions}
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
        caption={t('adminLists.content.table.caption')}
        data={posts.data}
        columns={columns}
        getRowId={(row) => row.id}
        isLoading={posts.isPending}
        error={posts.error}
        onRetry={() => void posts.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              icon={FilePenLineIcon}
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
              icon={FilePenLineIcon}
              title={t('adminLists.content.empty.title')}
              description={t('adminLists.content.empty.description')}
            />
          )
        }
      />
    </AdminListShell>
  );
}
