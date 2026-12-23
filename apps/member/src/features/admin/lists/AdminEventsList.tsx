import { CalendarIcon, PencilIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import {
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
import { useChapters, useEvents } from '@/data/hooks';
import { EVENT_STATUSES, EVENT_WHEN, type EventView } from '@/domain';
import { labelKeys, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { AdminListShell } from './AdminListShell';
import {
  DEFAULT_ADMIN_EVENTS_STATE,
  hasAdminEventsFilters,
  parseAdminEvents,
  serializeAdminEvents,
  toAdminEventsQuery,
  type AdminEventsState,
} from './listQuery';

/** Events of every chapter including drafts and cancelled ones; links to the detail and editor. */
export function AdminEventsList() {
  const { t } = useTranslation();
  const { text, pick } = useLocalized();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => parseAdminEvents(params), [params]);
  const events = useEvents(toAdminEventsQuery(state));
  const chapters = useChapters();
  const canEdit = policy.canAccessRoute('eventEdit');

  const change = (patch: Partial<AdminEventsState>) =>
    setParams(serializeAdminEvents({ ...state, ...patch }), { replace: true });
  const clear = () =>
    setParams(serializeAdminEvents(DEFAULT_ADMIN_EVENTS_STATE), { replace: true });
  const filtersActive = hasAdminEventsFilters(state);

  const whenOptions: FilterOption<AdminEventsState['when']>[] = EVENT_WHEN.map((value) => ({
    value,
    label: t(`adminLists.events.when.${value}`),
  }));
  const statusOptions: FilterOption<AdminEventsState['status']>[] = [
    { value: 'all', label: t('adminLists.events.filters.allStatuses') },
    ...EVENT_STATUSES.map((value) => ({ value, label: t(labelKeys.eventStatus(value)) })),
  ];
  const chapterOptions: FilterOption<string>[] = [
    { value: 'all', label: t('adminLists.filters.allChapters') },
    ...(chapters.data ?? []).map((chapter) => ({ value: chapter.id, label: text(chapter.name) })),
  ];

  const columns: DataTableColumn<EventView>[] = [
    {
      id: 'title',
      header: t('adminLists.events.table.title'),
      mobile: 'title',
      sortValue: (row) => pick(row.translations).value?.title,
      cell: (row) => {
        const content = pick(row.translations);
        return (
          <Link
            to={paths.eventDetail(row.id)}
            lang={content.lang}
            className="touch-hitbox font-medium underline-offset-4 hover:underline"
          >
            {content.value?.title || t('adminLists.events.untitled')}
          </Link>
        );
      },
    },
    {
      id: 'date',
      header: t('adminLists.events.table.date'),
      sortValue: (row) => row.startsAt,
      cell: (row) => <DateTime value={row.startsAt} format="dateTime" />,
    },
    {
      id: 'category',
      header: t('adminLists.events.table.category'),
      cell: (row) => t(labelKeys.eventCategory(row.category)),
    },
    {
      id: 'status',
      header: t('adminLists.table.status'),
      sortValue: (row) => row.status,
      cell: (row) => <StatusBadge kind="event" status={row.status} />,
    },
    {
      id: 'chapter',
      header: t('adminLists.table.chapter'),
      sortValue: (row) => text(row.chapterName),
      cell: (row) => (row.chapterName ? text(row.chapterName) : t('adminLists.national')),
    },
    {
      id: 'rsvp',
      header: t('adminLists.events.table.rsvp'),
      cell: (row) =>
        row.totals.capacity === null
          ? t('adminLists.events.rsvpUnlimited', { going: row.totals.going })
          : t('adminLists.events.rsvpCapacity', {
              going: row.totals.going,
              capacity: row.totals.capacity,
            }),
    },
    ...(canEdit
      ? [
          {
            id: 'actions',
            header: t('adminLists.events.table.actions'),
            hideHeader: true,
            mobile: 'full',
            interactive: true,
            cell: (row: EventView) => (
              <Button asChild variant="outline" size="sm">
                <Link
                  to={paths.eventEdit(row.id)}
                  aria-label={t('adminLists.events.editAria', {
                    title: pick(row.translations).value?.title ?? '',
                  })}
                >
                  <PencilIcon aria-hidden="true" />
                  {t('adminLists.events.edit')}
                </Link>
              </Button>
            ),
          } satisfies DataTableColumn<EventView>,
        ]
      : []),
  ];

  return (
    <AdminListShell
      title={t('nav.admin.events')}
      description={t('adminLists.events.description')}
      filtersLabel={t('adminLists.events.filters.label')}
      filtersActive={filtersActive}
      onClear={clear}
      resultCount={events.data ? t('adminLists.events.count', { count: events.data.length }) : ''}
      filters={
        <>
          <SearchInput
            className="sm:col-span-2 lg:col-span-4"
            value={state.q}
            onChange={(q) => change({ q })}
            label={t('adminLists.events.search.label')}
            placeholder={t('adminLists.events.search.placeholder')}
          />
          <FilterSelect
            label={t('adminLists.events.filters.when')}
            value={state.when}
            onValueChange={(when) => change({ when })}
            options={whenOptions}
          />
          <FilterSelect
            label={t('adminLists.table.status')}
            value={state.status}
            onValueChange={(status) => change({ status })}
            options={statusOptions}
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
        caption={t('adminLists.events.table.caption')}
        data={events.data}
        columns={columns}
        getRowId={(row) => row.id}
        isLoading={events.isPending}
        error={events.error}
        onRetry={() => void events.refetch()}
        emptyState={
          filtersActive ? (
            <EmptyState
              icon={CalendarIcon}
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
              icon={CalendarIcon}
              title={t('adminLists.events.empty.title')}
              description={t('adminLists.events.empty.description')}
            />
          )
        }
      />
    </AdminListShell>
  );
}
