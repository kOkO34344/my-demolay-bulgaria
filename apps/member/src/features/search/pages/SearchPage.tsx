import { SearchIcon, SearchXIcon } from 'lucide-react';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack } from '@/components/common/Section';
import {
  useCurrentMember,
  useDirectory,
  useEvents,
  useFeed,
  useMembers,
  useResources,
} from '@/data/hooks';
import { paths } from '@/lib/routes';

import { matchesDirectoryQuery } from '../../chapter/directoryQuery';
import { EventResult } from '../components/EventResult';
import { PersonResult } from '../components/PersonResult';
import { PostResult } from '../components/PostResult';
import { ResourceResult } from '../components/ResourceResult';
import { RosterPersonResult } from '../components/RosterPersonResult';
import { SearchForm } from '../components/SearchForm';
import { SearchGroup, type SearchGroupProps } from '../components/SearchGroup';
import { cleanQuery, normalizeQuery, RESULTS_PER_GROUP } from '../searchQuery';

type QueryLike = {
  isPending: boolean;
  isError: boolean;
  isPlaceholderData: boolean;
};

/** What a group shows: skeleton while the query for this very text is in flight, error, or rows. */
function stateOf(query: QueryLike): SearchGroupProps['state'] {
  if (query.isError) return 'error';
  if (query.isPending || query.isPlaceholderData) return 'loading';
  return 'ready';
}

interface Group {
  key: string;
  title: string;
  state: SearchGroupProps['state'];
  error: unknown;
  refetch: () => unknown;
  isFetching: boolean;
  total: number;
  rows: ReactNode;
  seeAll: { to: string; label: string };
}

/**
 * Global search over what the reader may open: news, events, documents and people. The page composes
 * the owning screens' own hooks (so it can never show a result they would not), one group each, with
 * its own loading and failure state. The query lives in `?q=`.
 */
export default function SearchPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();

  const rawQuery = params.get('q') ?? '';
  const query = normalizeQuery(rawQuery);
  const search = query ?? undefined;

  const canNews = query !== null && policy.canAccessRoute('news');
  const canEvents = query !== null && policy.canAccessRoute('events');
  const canDocuments = query !== null && policy.canAccessRoute('resources');
  const canRoster = query !== null && policy.canAccessRoute('members');
  const canDirectory = query !== null && !canRoster && policy.canAccessRoute('chapter');

  const news = useFeed({ search }, { enabled: canNews });
  const events = useEvents({ when: 'all', search }, { enabled: canEvents });
  const documents = useResources({ search }, { enabled: canDocuments });
  const roster = useMembers(
    { search, status: 'all', page: 1, pageSize: RESULTS_PER_GROUP },
    { enabled: canRoster },
  );
  const me = useCurrentMember({ enabled: canDirectory });
  const directory = useDirectory(me.data?.chapterId, { enabled: canDirectory });

  const writeQuery = useCallback(
    (next: string) => {
      setParams(
        (previous) => {
          const copy = new URLSearchParams(previous);
          if (next) copy.set('q', next);
          else copy.delete('q');
          return copy;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const groups: Group[] = [];
  const seeAllLabel = (total: number, group: string) =>
    t('search.groups.seeAll', { count: total, group });

  if (query && canNews) {
    const title = t('search.groups.news');
    const items = news.data ?? [];
    groups.push({
      key: 'news',
      title,
      state: stateOf(news),
      error: news.error,
      refetch: news.refetch,
      isFetching: news.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((post) => <PostResult key={post.id} post={post} />),
      seeAll: { to: paths.news({ q: query }), label: seeAllLabel(items.length, title) },
    });
  }
  if (query && canEvents) {
    const title = t('search.groups.events');
    const items = events.data ?? [];
    groups.push({
      key: 'events',
      title,
      state: stateOf(events),
      error: events.error,
      refetch: events.refetch,
      isFetching: events.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((event) => <EventResult key={event.id} event={event} />),
      seeAll: { to: paths.events({ q: query }), label: seeAllLabel(items.length, title) },
    });
  }
  if (query && canDocuments) {
    const title = t('search.groups.documents');
    const items = documents.data ?? [];
    groups.push({
      key: 'documents',
      title,
      state: stateOf(documents),
      error: documents.error,
      refetch: documents.refetch,
      isFetching: documents.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((resource) => <ResourceResult key={resource.id} resource={resource} />),
      seeAll: { to: paths.resources({ q: query }), label: seeAllLabel(items.length, title) },
    });
  }
  if (query && canRoster) {
    const items = roster.data?.items ?? [];
    groups.push({
      key: 'people',
      title: t('search.groups.people'),
      state: stateOf(roster),
      error: roster.error,
      refetch: roster.refetch,
      isFetching: roster.isFetching,
      total: roster.data?.total ?? 0,
      rows: items.map((member) => <RosterPersonResult key={member.userId} member={member} />),
      seeAll: { to: paths.members({ q: query }), label: t('search.groups.openRoster') },
    });
  } else if (query && canDirectory) {
    const matches = (directory.data ?? []).filter((entry) => matchesDirectoryQuery(entry, query));
    groups.push({
      key: 'people',
      title: t('search.groups.people'),
      state: me.isError ? 'error' : stateOf(directory),
      error: me.isError ? me.error : directory.error,
      refetch: me.isError ? me.refetch : directory.refetch,
      isFetching: me.isFetching || directory.isFetching,
      total: matches.length,
      rows: matches
        .slice(0, RESULTS_PER_GROUP)
        .map((entry) => <PersonResult key={entry.id} entry={entry} />),
      seeAll: { to: paths.chapter(), label: t('search.groups.openDirectory') },
    });
  }

  const settled = query !== null && groups.every((group) => group.state !== 'loading');
  const anyError = groups.some((group) => group.state === 'error');
  const total = groups.reduce((sum, group) => sum + (group.state === 'ready' ? group.total : 0), 0);
  const sectionsWithResults = groups.filter(
    (group) => group.state === 'ready' && group.total > 0,
  ).length;
  const allEmpty = settled && !anyError && total === 0;

  const liveText = !settled
    ? ''
    : total === 0
      ? t('search.live.none')
      : t('search.live.count', {
          count: total,
          sections: t('search.live.sections', { count: sectionsWithResults }),
        });

  return (
    <>
      <PageHeader title={t('nav.search')} description={t('search.page.description')} />
      <PageStack>
        <SearchForm
          value={rawQuery}
          onSearch={writeQuery}
          onDraftChange={writeQuery}
          landmarkLabel={t('search.landmark.page')}
          label={t('search.form.label')}
          showLabel
        />

        <div role="status" aria-live="polite" className="sr-only">
          {liveText}
        </div>

        {query === null ? (
          <EmptyState
            variant="card"
            icon={SearchIcon}
            title={t('search.prompt.title')}
            description={t('search.prompt.description')}
          />
        ) : allEmpty ? (
          <EmptyState
            variant="card"
            icon={SearchXIcon}
            title={t('search.empty.title', { query: cleanQuery(rawQuery) })}
            description={t('search.empty.description')}
          />
        ) : (
          groups.map((group) => (
            <SearchGroup
              key={group.key}
              title={group.title}
              state={group.state}
              error={group.error}
              onRetry={() => void group.refetch()}
              isRetrying={group.isFetching}
              total={group.total}
              seeAll={group.seeAll}
            >
              {group.rows}
            </SearchGroup>
          ))
        )}
      </PageStack>
    </>
  );
}
