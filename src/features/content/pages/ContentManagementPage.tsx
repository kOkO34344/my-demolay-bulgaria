import { FilePenLineIcon, InboxIcon, PlusIcon, SearchXIcon } from 'lucide-react';
import { useCallback } from 'react';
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
import { useManagedPosts } from '@/data/hooks';
import {
  ANNOUNCEMENT_STATUSES,
  AUDIENCE_SCOPES,
  type AnnouncementStatus,
  type AudienceScope,
  type ManagedAnnouncementQuery,
} from '@/domain';
import { labelKeys } from '@/i18n/labels';
import { paths } from '@/lib/routes';

import { ManagedPostCard } from '../components/ManagedPostCard';

const TABS = ['review', 'mine', 'all'] as const;
type Tab = (typeof TABS)[number];

function oneOf<T extends string>(values: readonly T[], value: string | null, fallback: T): T {
  return (values as readonly string[]).includes(value ?? '') ? (value as T) : fallback;
}

/**
 * Posts in the member area (docs/ROADMAP.md §4: "New post", "Draft posts"). Approvers get "To
 * review" (submissions to publish or return, and public-site sign-offs); everyone who writes posts
 * gets "My posts"; publishers and approvers get "All posts" with filters. Tab, filters and search
 * live in the URL (?tab=&status=&scope=&q=).
 */
export default function ContentManagementPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const [params, setParams] = useSearchParams();

  const canReview = policy.can('post.approve');
  const canWrite = policy.can('post.create');
  const canSeeAll = canReview || policy.can('post.publish');
  const tabs = TABS.filter(
    (tab) =>
      (tab === 'review' && canReview) ||
      (tab === 'mine' && canWrite) ||
      (tab === 'all' && canSeeAll),
  );

  const review = useManagedPosts({ awaitingMyReview: true }, { enabled: canReview });
  const reviewCount = review.data?.length ?? 0;
  // Stable default (no jump when the review count arrives): approvers start on their queue.
  const defaultTab: Tab = tabs[0] ?? 'mine';
  const tab = oneOf(tabs, params.get('tab'), defaultTab);
  const status = oneOf<AnnouncementStatus | 'all'>(
    ['all', ...ANNOUNCEMENT_STATUSES],
    params.get('status'),
    'all',
  );
  const scope = oneOf<AudienceScope | 'all'>(
    ['all', ...AUDIENCE_SCOPES],
    params.get('scope'),
    'all',
  );
  const search = params.get('q') ?? '';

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

  const query: ManagedAnnouncementQuery =
    tab === 'review'
      ? { awaitingMyReview: true, search: search || undefined }
      : {
          authoredByMe: tab === 'mine' || undefined,
          status,
          scope: tab === 'all' ? scope : 'all',
          search: search || undefined,
        };
  const list = useManagedPosts(query);
  const posts = list.data ?? [];
  const filtered =
    search !== '' || (tab !== 'review' && (status !== 'all' || (tab === 'all' && scope !== 'all')));

  const clearFilters = () =>
    setParams(tab === defaultTab ? new URLSearchParams() : new URLSearchParams({ tab }), {
      replace: true,
    });

  return (
    <>
      <PageHeader
        title={t('nav.contentManagement')}
        description={t('content.description')}
        actions={
          canWrite ? (
            <Button asChild>
              <Link to={paths.contentCreate()}>
                <PlusIcon aria-hidden="true" />
                {t('content.newPost')}
              </Link>
            </Button>
          ) : null
        }
      />
      <PageStack>
        {tabs.length > 1 ? (
          <SegmentedFilter
            label={t('content.tabs.label')}
            value={tab}
            onValueChange={(value) =>
              setParams(new URLSearchParams({ tab: value }), { replace: true })
            }
            options={tabs.map((value) => ({
              value,
              label: t(`content.tabs.${value}`),
              count: value === 'review' ? reviewCount : undefined,
            }))}
          />
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          {tab !== 'review' ? (
            <FilterSelect
              label={t('content.filters.status')}
              value={status}
              onValueChange={(value) => setParam('status', value === 'all' ? null : value)}
              options={[
                { value: 'all', label: t('content.filters.allStatuses') },
                ...ANNOUNCEMENT_STATUSES.map((value) => ({
                  value,
                  label: t(labelKeys.contentStatus(value)),
                })),
              ]}
              className="sm:w-56"
            />
          ) : null}
          {tab === 'all' ? (
            <FilterSelect
              label={t('content.filters.scope')}
              value={scope}
              onValueChange={(value) => setParam('scope', value === 'all' ? null : value)}
              options={[
                { value: 'all', label: t('content.filters.allScopes') },
                ...AUDIENCE_SCOPES.map((value) => ({
                  value,
                  label: t(labelKeys.audienceScope(value)),
                })),
              ]}
              className="sm:w-56"
            />
          ) : null}
          <SearchInput
            label={t('content.filters.searchLabel')}
            placeholder={t('content.filters.searchPlaceholder')}
            value={search}
            onChange={(value) => setParam('q', value.trim() || null)}
            className="sm:w-64"
          />
        </div>

        <p role="status" aria-live="polite" className="sr-only">
          {list.isSuccess ? t('news.feed.resultCount', { count: posts.length }) : ''}
        </p>

        {list.isPending ? (
          <ListSkeleton rows={4} />
        ) : list.isError ? (
          <ErrorState
            error={list.error}
            onRetry={() => void list.refetch()}
            isRetrying={list.isRefetching}
          />
        ) : posts.length === 0 ? (
          filtered ? (
            <EmptyState
              variant="card"
              icon={SearchXIcon}
              title={t('common.states.noResultsTitle')}
              description={search ? t('common.states.noResultsFor', { query: search }) : undefined}
              action={
                <Button variant="outline" onClick={clearFilters}>
                  {t('common.actions.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              variant="card"
              icon={tab === 'review' ? InboxIcon : FilePenLineIcon}
              title={t(`content.empty.${tab}.title`)}
              description={t(`content.empty.${tab}.description`)}
            />
          )
        ) : (
          <ul className="flex flex-col gap-3" aria-label={t(`content.tabs.${tab}`)}>
            {posts.map((post) => (
              <li key={post.id}>
                <ManagedPostCard post={post} />
              </li>
            ))}
          </ul>
        )}
      </PageStack>
    </>
  );
}
