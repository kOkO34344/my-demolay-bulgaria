import { CalendarIcon, PlusIcon, SearchXIcon } from 'lucide-react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { FilterSelect } from '@/components/common/FilterSelect';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { SearchInput } from '@/components/common/SearchInput';
import { PageStack } from '@/components/common/Section';
import { SegmentedFilter } from '@/components/common/SegmentedFilter';
import { Button } from '@/components/ui/button';
import { useChapters, useEvents } from '@/data/hooks';
import {
  EVENT_CATEGORIES,
  EVENT_SCOPES,
  type EventCategory,
  type EventScope,
  type EventView,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { toSofiaMonthKey, useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { AudienceInsightsPanel } from '../components/AudienceInsightsPanel';
import { EventCard } from '../components/EventCard';
import { ObligatoryDaysPanel } from '../components/obligatory/ObligatoryDaysPanel';

type Tab = 'upcoming' | 'past' | 'drafts';

function oneOf<T extends string>(values: readonly T[], raw: string | null, fallback: T): T {
  return (values as readonly string[]).includes(raw ?? '') ? (raw as T) : fallback;
}

interface EventGroup {
  /** "2026-10" for a month group, "2026" for a year group. */
  key: string;
  events: EventView[];
}

/**
 * Groups events (already sorted by the server) under "October 2026"-style month headings, or, for the
 * past list, under one heading per year ("2026"), newest first.
 */
function groupEvents(events: EventView[], by: 'month' | 'year'): EventGroup[] {
  const groups: EventGroup[] = [];
  for (const event of events) {
    const month = toSofiaMonthKey(event.startsAt);
    const key = by === 'year' ? month.slice(0, 4) : month;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.events.push(event);
    else groups.push({ key, events: [event] });
  }
  return groups;
}

const NATIONAL_CHAPTER = 'national';

/**
 * Calendar of national and chapter events. Upcoming (soonest first) and past (newest first) tabs,
 * scope, chapter, category and search live in the URL (?tab=&scope=&chapter=&category=&q=).
 * The chapter filter is `national` or a chapter id; choosing one clears the scope filter and the other way round.
 */
export default function EventsPage() {
  const { t } = useTranslation();
  const { monthYear } = useFormatters();
  const [params, setParams] = useSearchParams();
  const policy = usePolicy();
  const canSeeDrafts = policy.can('event.update');
  const tab = oneOf<Tab>(
    canSeeDrafts ? ['upcoming', 'past', 'drafts'] : ['upcoming', 'past'],
    params.get('tab'),
    'upcoming',
  );
  const scope = oneOf<EventScope | 'all'>(['all', ...EVENT_SCOPES], params.get('scope'), 'all');
  const category = oneOf<EventCategory | 'all'>(
    ['all', ...EVENT_CATEGORIES],
    params.get('category'),
    'all',
  );
  const search = params.get('q') ?? '';
  const { text } = useLocalized();
  const chapters = useChapters();
  const chapterParam = params.get('chapter');
  // An unknown id (a stale link) reads as All once the chapters are loaded.
  const chapter =
    chapterParam === NATIONAL_CHAPTER ||
    (chapterParam && (!chapters.data || chapters.data.some((c) => c.id === chapterParam)))
      ? chapterParam
      : 'all';
  const chapterId = chapter !== 'all' && chapter !== NATIONAL_CHAPTER ? chapter : undefined;
  const queryScope: EventScope | 'all' = chapter === NATIONAL_CHAPTER ? 'national' : scope;

  const setParam = useCallback(
    (key: string, value: string | null) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const query = useEvents(
    tab === 'drafts'
      ? {
          when: 'all',
          status: 'draft',
          includeUnpublished: true,
          scope: queryScope,
          chapterId,
          category,
          search: search || undefined,
        }
      : { when: tab, scope: queryScope, chapterId, category, search: search || undefined },
  );
  const events = query.data;
  const groups = useMemo(
    () => groupEvents(events ?? [], tab === 'past' ? 'year' : 'month'),
    [events, tab],
  );
  const filtered = scope !== 'all' || chapter !== 'all' || category !== 'all' || search !== '';

  const chapterOptions = [
    { value: 'all', label: t('events.list.allChapters') },
    { value: NATIONAL_CHAPTER, label: t('events.list.nationalOnly') },
    ...(chapters.data ?? []).map((c) => ({ value: c.id, label: text(c.name) })),
  ];

  const clearFilters = () =>
    setParams(tab !== 'upcoming' ? new URLSearchParams({ tab }) : new URLSearchParams(), {
      replace: true,
    });

  return (
    <>
      <PageHeader
        title={t('nav.events')}
        description={t('events.list.description')}
        actions={
          policy.canAccessRoute('eventCreate') || policy.canAccessRoute('eventAdd') ? (
            <div className="flex flex-wrap gap-2">
              {policy.canAccessRoute('eventAdd') ? (
                <Button
                  asChild
                  variant={policy.canAccessRoute('eventCreate') ? 'outline' : 'default'}
                >
                  <Link to={paths.eventAdd()}>
                    <PlusIcon aria-hidden="true" />
                    {t('eventsOpen.title')}
                  </Link>
                </Button>
              ) : null}
              {policy.canAccessRoute('eventCreate') ? (
                <Button asChild>
                  <Link to={paths.eventCreate()}>
                    <PlusIcon aria-hidden="true" />
                    {t('eventEditor.actions.newEvent')}
                  </Link>
                </Button>
              ) : null}
            </div>
          ) : null
        }
      />
      <PageStack>
        <AudienceInsightsPanel />
        {tab === 'upcoming' ? <ObligatoryDaysPanel /> : null}
        <div className="flex flex-col gap-3">
          <SegmentedFilter
            label={t('events.list.whenLabel')}
            value={tab}
            onValueChange={(value) => setParam('tab', value === 'upcoming' ? null : value)}
            options={[
              { value: 'upcoming', label: t('events.list.upcoming') },
              { value: 'past', label: t('events.list.past') },
              ...(canSeeDrafts ? [{ value: 'drafts', label: t('eventEditor.list.drafts') }] : []),
            ]}
          />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end">
            <SearchInput
              label={t('events.list.searchLabel')}
              placeholder={t('events.list.searchPlaceholder')}
              value={search}
              onChange={(value) => setParam('q', value.trim() || null)}
              className="col-span-2 sm:col-span-1"
            />
            <FilterSelect
              label={t('common.labels.scope')}
              value={scope}
              onValueChange={(value) =>
                setParams(
                  (previous) => {
                    const next = new URLSearchParams(previous);
                    next.delete('chapter');
                    if (value === 'all') next.delete('scope');
                    else next.set('scope', value);
                    return next;
                  },
                  { replace: true },
                )
              }
              options={[
                { value: 'all', label: t('events.list.allScopes') },
                ...EVENT_SCOPES.map((value) => ({
                  value,
                  label: t(labelKeys.audienceScope(value)),
                })),
              ]}
              triggerClassName="min-w-0 sm:w-44"
            />
            <FilterSelect
              label={t('common.labels.chapter')}
              value={chapter}
              onValueChange={(value) =>
                setParams(
                  (previous) => {
                    const next = new URLSearchParams(previous);
                    next.delete('scope');
                    if (value === 'all') next.delete('chapter');
                    else next.set('chapter', value);
                    return next;
                  },
                  { replace: true },
                )
              }
              options={chapterOptions}
              disabled={chapters.isPending}
              triggerClassName="min-w-0 sm:w-52"
              className="col-span-2 sm:col-span-1"
            />
            <FilterSelect
              label={t('common.labels.category')}
              value={category}
              onValueChange={(value) => setParam('category', value === 'all' ? null : value)}
              options={[
                { value: 'all', label: t('events.list.allCategories') },
                ...EVENT_CATEGORIES.map((value) => ({
                  value,
                  label: t(labelKeys.eventCategory(value)),
                })),
              ]}
              triggerClassName="min-w-0 sm:w-48"
            />
          </div>
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {query.isSuccess ? t('events.list.resultCount', { count: events?.length ?? 0 }) : ''}
        </p>

        {query.isPending ? (
          <ListSkeleton rows={4} />
        ) : query.isError ? (
          <ErrorState
            error={query.error}
            onRetry={() => void query.refetch()}
            isRetrying={query.isRefetching}
          />
        ) : groups.length === 0 ? (
          filtered ? (
            <EmptyState
              variant="card"
              icon={SearchXIcon}
              title={t('common.states.noResultsTitle')}
              description={
                search
                  ? t('common.states.noResultsFor', { query: search })
                  : t('events.list.noMatches')
              }
              action={
                <Button variant="outline" onClick={clearFilters}>
                  {t('common.actions.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              variant="card"
              icon={CalendarIcon}
              title={
                tab === 'drafts'
                  ? t('eventEditor.list.emptyDraftsTitle')
                  : tab === 'past'
                    ? t('events.list.emptyPastTitle')
                    : t('events.list.emptyTitle')
              }
              description={
                tab === 'drafts'
                  ? t('eventEditor.list.emptyDraftsDescription')
                  : tab === 'past'
                    ? t('events.list.emptyPastDescription')
                    : t('events.list.emptyDescription')
              }
            />
          )
        ) : (
          <div className="flex flex-col gap-8">
            {groups.map((group) => (
              <section key={group.key} aria-labelledby={`events-group-${group.key}`}>
                <h2
                  id={`events-group-${group.key}`}
                  className="mb-3 font-sans text-xs font-bold tracking-[0.14em] text-muted-foreground uppercase"
                >
                  {tab === 'past' ? group.key : monthYear(`${group.key}-15T12:00:00.000Z`)}
                </h2>
                <ul className="flex flex-col gap-3">
                  {group.events.map((event) => (
                    <li key={event.id}>
                      <EventCard
                        event={event}
                        headingLevel={3}
                        to={
                          tab === 'drafts' &&
                          policy.canManageEvent(event) &&
                          policy.canAccessRoute('eventEdit')
                            ? paths.eventEdit(event.id)
                            : undefined
                        }
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </PageStack>
    </>
  );
}
