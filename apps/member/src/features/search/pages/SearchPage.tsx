import { SearchIcon, SearchXIcon } from 'lucide-react';
import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { usePolicy, useSubject } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack } from '@/components/common/Section';
import {
  useChapters,
  useCurrentMember,
  useDirectory,
  useEvents,
  useFeed,
  useMembers,
  useResources,
} from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import {
  directoryFields,
  eventFields,
  filterByQuery,
  postFields,
  resourceFields,
  unionResults,
} from '../contentMatch';
import { EventResult } from '../components/EventResult';
import { PersonResult } from '../components/PersonResult';
import { PostResult } from '../components/PostResult';
import { ResourceResult } from '../components/ResourceResult';
import { RosterPersonResult } from '../components/RosterPersonResult';
import { SearchForm } from '../components/SearchForm';
import { SearchGroup, type SearchGroupProps } from '../components/SearchGroup';
import { SectionResult } from '../components/SectionResult';
import { cleanQuery, normalizeQuery, RESULTS_PER_GROUP } from '../searchQuery';
import { findSections, sectionCandidates, visibleSections, type FixedT } from '../sectionIndex';
import {
  closestMatch,
  counterpartQuery,
  matchesText,
  skeleton,
  type SuggestionCandidate,
} from '../textMatch';

/** At most this many results in all (sections included) still count as "few": a suggestion is shown. */
const FEW_RESULTS = 2;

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
  seeAll?: { to: string; label: string };
}

/** Loading while the search or the full list is in flight; an error only when the search itself failed. */
function combinedState(primary: QueryLike, ...others: QueryLike[]): SearchGroupProps['state'] {
  if (primary.isError) return 'error';
  if (primary.isPending || primary.isPlaceholderData) return 'loading';
  if (others.some((other) => !other.isError && (other.isPending || other.isPlaceholderData)))
    return 'loading';
  return 'ready';
}

/**
 * Global search over what the reader may open: sections, news, events, documents and people. The page
 * composes the owning screens' own hooks (so it can never show a result they would not), one group
 * each, with its own loading and failure state. Each group joins three views of the same
 * repositories: the owning screen's own search for the typed text, the same search for its
 * other-script spelling, and a client-side match (Latin or Cyrillic, typo-tolerant suggestions) over
 * the list the reader can already open. The query lives in `?q=`.
 */
export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const { text, pick } = useLocalized();
  const policy = usePolicy();
  const subject = useSubject();
  const [params, setParams] = useSearchParams();

  const rawQuery = params.get('q') ?? '';
  const query = normalizeQuery(rawQuery);
  const search = query ?? undefined;
  const alt = query ? counterpartQuery(query) : null;
  const altSearch = alt ?? undefined;

  const canNews = query !== null && policy.canAccessRoute('news');
  const canEvents = query !== null && policy.canAccessRoute('events');
  const canDocuments = query !== null && policy.canAccessRoute('resources');
  const canRoster = query !== null && policy.canAccessRoute('members');
  const canDirectory = query !== null && !canRoster && policy.canAccessRoute('chapter');

  const news = useFeed({ search }, { enabled: canNews });
  const newsAlt = useFeed({ search: altSearch }, { enabled: canNews && alt !== null });
  const newsAll = useFeed({}, { enabled: canNews });
  const events = useEvents({ when: 'all', search }, { enabled: canEvents });
  const eventsAlt = useEvents(
    { when: 'all', search: altSearch },
    { enabled: canEvents && alt !== null },
  );
  const eventsAll = useEvents({ when: 'all' }, { enabled: canEvents });
  const documents = useResources({ search }, { enabled: canDocuments });
  const documentsAlt = useResources(
    { search: altSearch },
    { enabled: canDocuments && alt !== null },
  );
  const documentsAll = useResources({}, { enabled: canDocuments });
  const roster = useMembers(
    { search, status: 'all', page: 1, pageSize: RESULTS_PER_GROUP },
    { enabled: canRoster },
  );
  const rosterAlt = useMembers(
    { search: altSearch, status: 'all', page: 1, pageSize: RESULTS_PER_GROUP },
    { enabled: canRoster && alt !== null },
  );
  const me = useCurrentMember({ enabled: canDirectory });
  const directory = useDirectory(me.data?.chapterId, { enabled: canDirectory });
  const chapters = useChapters({ enabled: query !== null });

  const enT = i18n.getFixedT('en') as FixedT;
  const bgT = i18n.getFixedT('bg') as FixedT;
  const sections = visibleSections(subject);
  const sectionHits = query ? findSections(query, sections, enT, bgT) : [];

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
  /** "See all" goes to the spelling that found more, since the owning screens match plain text. */
  const seeAllQuery = (own: number, other: number) => (alt !== null && other > own ? alt : query);

  if (query && sectionHits.length > 0) {
    groups.push({
      key: 'sections',
      title: t('search.groups.sections'),
      state: 'ready',
      error: null,
      refetch: () => undefined,
      isFetching: false,
      total: sectionHits.length,
      rows: sectionHits
        .slice(0, RESULTS_PER_GROUP)
        .map((entry) => <SectionResult key={entry.id} entry={entry} />),
    });
  }
  if (query && canNews) {
    const title = t('search.groups.news');
    const items = unionResults(
      newsAll.data,
      news.data,
      newsAlt.data,
      filterByQuery(newsAll.data ?? [], query, postFields),
    );
    groups.push({
      key: 'news',
      title,
      state: combinedState(news, newsAll, newsAlt),
      error: news.error,
      refetch: news.refetch,
      isFetching: news.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((post) => <PostResult key={post.id} post={post} />),
      seeAll: {
        to: paths.news({
          q: seeAllQuery(news.data?.length ?? 0, newsAlt.data?.length ?? 0) ?? query,
        }),
        label: seeAllLabel(items.length, title),
      },
    });
  }
  if (query && canEvents) {
    const title = t('search.groups.events');
    const items = unionResults(
      eventsAll.data,
      events.data,
      eventsAlt.data,
      filterByQuery(eventsAll.data ?? [], query, eventFields),
    );
    groups.push({
      key: 'events',
      title,
      state: combinedState(events, eventsAll, eventsAlt),
      error: events.error,
      refetch: events.refetch,
      isFetching: events.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((event) => <EventResult key={event.id} event={event} />),
      seeAll: {
        to: paths.events({
          q: seeAllQuery(events.data?.length ?? 0, eventsAlt.data?.length ?? 0) ?? query,
        }),
        label: seeAllLabel(items.length, title),
      },
    });
  }
  if (query && canDocuments) {
    const title = t('search.groups.documents');
    const items = unionResults(
      documentsAll.data,
      documents.data,
      documentsAlt.data,
      filterByQuery(documentsAll.data ?? [], query, resourceFields),
    );
    groups.push({
      key: 'documents',
      title,
      state: combinedState(documents, documentsAll, documentsAlt),
      error: documents.error,
      refetch: documents.refetch,
      isFetching: documents.isFetching,
      total: items.length,
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((resource) => <ResourceResult key={resource.id} resource={resource} />),
      seeAll: {
        to: paths.resources({
          q: seeAllQuery(documents.data?.length ?? 0, documentsAlt.data?.length ?? 0) ?? query,
        }),
        label: seeAllLabel(items.length, title),
      },
    });
  }
  if (query && canRoster) {
    const first = roster.data?.items ?? [];
    const second = rosterAlt.data?.items ?? [];
    const seen = new Set(first.map((member) => member.userId));
    const items = [...first, ...second.filter((member) => !seen.has(member.userId))];
    const rosterAltTotal = rosterAlt.data?.total ?? 0;
    groups.push({
      key: 'people',
      title: t('search.groups.people'),
      state: combinedState(roster, ...(alt !== null ? [rosterAlt] : [])),
      error: roster.error,
      refetch: roster.refetch,
      isFetching: roster.isFetching,
      total: Math.max(roster.data?.total ?? 0, rosterAltTotal, items.length),
      rows: items
        .slice(0, RESULTS_PER_GROUP)
        .map((member) => <RosterPersonResult key={member.userId} member={member} />),
      seeAll: {
        to: paths.members({
          q: seeAllQuery(roster.data?.total ?? 0, rosterAltTotal) ?? query,
        }),
        label: t('search.groups.openRoster'),
      },
    });
  } else if (query && canDirectory) {
    const matches = (directory.data ?? []).filter((entry) =>
      matchesText(query, ...directoryFields(entry)),
    );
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

  // "Did you mean": only for no or few results, from names the reader can already see.
  const suggestion = ((): string | null => {
    if (!query || !settled || total > FEW_RESULTS) return null;
    const pool: Array<SuggestionCandidate<unknown>> = [
      ...sectionCandidates(sections, (key) => t(key), enT, bgT),
      ...(eventsAll.data ?? []).map((event) => ({
        label: pick(event.translations).value?.title ?? '',
        value: event.id,
      })),
      ...(documentsAll.data ?? []).map((resource) => ({
        label: pick(resource.translations).value?.title ?? '',
        value: resource.id,
      })),
      ...(newsAll.data ?? []).map((post) => ({
        label: pick(post.translations).value?.title ?? '',
        value: post.id,
      })),
      ...(chapters.data ?? []).flatMap((chapter) => [
        {
          label: text(chapter.name),
          alternates: [chapter.name.en, chapter.name.bg],
          value: chapter.id,
        },
        {
          label: text(chapter.city),
          alternates: [chapter.city.en, chapter.city.bg],
          value: chapter.id,
        },
      ]),
    ].filter((candidate) => candidate.label);
    const best = closestMatch(query, pool);
    if (!best) return null;
    // Never suggest what was typed (or what already contains it: that would have been found).
    return skeleton(best.label).includes(skeleton(query)) ? null : best.label;
  })();

  const liveText = !settled
    ? ''
    : total === 0
      ? t('search.live.none')
      : t('search.live.count', {
          count: total,
          sections: t('search.live.sections', { count: sectionsWithResults }),
        });

  const suggestionNode = suggestion ? (
    <p className="text-sm">
      {t('search.suggest.label')}{' '}
      <button
        type="button"
        onClick={() => writeQuery(suggestion)}
        className="rounded-sm font-semibold text-primary underline underline-offset-4 focus-ring"
      >
        {suggestion}
      </button>
      ?
    </p>
  ) : null;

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
            action={suggestionNode}
          />
        ) : (
          <>
            {suggestionNode}
            {groups.map((group) => (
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
            ))}
          </>
        )}
      </PageStack>
    </>
  );
}
