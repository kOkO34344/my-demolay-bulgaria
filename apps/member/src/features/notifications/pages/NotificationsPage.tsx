import { BellIcon, CheckCheckIcon, SearchXIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';

import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack } from '@/components/common/Section';
import { ResponsiveTabs } from '@/components/common/ResponsiveTabs';
import { Button } from '@/components/ui/button';
import { errorMessageKey } from '@/data/errors';
import {
  useMarkAllNotificationsRead,
  useNotifications,
  useUnreadNotificationCount,
} from '@/data/hooks';
import type { NotificationCategory } from '@/domain';

import { EventPromptsNotice } from '../components/EventPromptsNotice';
import { NotificationFilters } from '../components/NotificationFilters';
import { NotificationList } from '../components/NotificationList';
import { PreferencesPanel } from '../components/PreferencesPanel';
import { parseCategory } from '../notificationsView';

const PAGE_SIZE = 20;
type Tab = 'list' | 'preferences';

function NotificationsListTab() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const filter = params.get('unread') === '1' ? 'unread' : 'all';
  const category = parseCategory(params.get('category'));
  const filtered = filter !== 'all' || category !== 'all';

  const [limit, setLimit] = useState(PAGE_SIZE);
  const focusIndex = useRef<number | null>(null);
  const [loadedMore, setLoadedMore] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // One extra row tells us whether "Show more" has anything left to show.
  const query = useNotifications({ filter, category, limit: limit + 1 });
  const unreadCount = useUnreadNotificationCount();
  const markAll = useMarkAllNotificationsRead();

  const rows = query.data?.slice(0, limit) ?? [];
  const hasMore = (query.data?.length ?? 0) > limit;

  useEffect(() => {
    const index = focusIndex.current;
    if (index === null || rows.length <= index) return;
    listRef.current?.querySelector<HTMLElement>(`[data-notification-index="${index}"]`)?.focus();
    focusIndex.current = null;
  }, [rows.length]);

  const setParam = (key: string, value: string | null) => {
    setLimit(PAGE_SIZE);
    setLoadedMore(false);
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };

  const clearFilters = () => {
    setLimit(PAGE_SIZE);
    setLoadedMore(false);
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete('unread');
        next.delete('category');
        return next;
      },
      { replace: true },
    );
  };

  const showMore = () => {
    const shown = rows.length;
    setLimit(limit + PAGE_SIZE);
    focusIndex.current = shown;
    setLoadedMore(true);
  };

  const markAllRead = () =>
    markAll.mutate(undefined, {
      onSuccess: () => toast.success(t('notifications.list.allRead')),
      onError: (error) => {
        const { key, params: errorParams } = errorMessageKey(error);
        toast.error(t(key, errorParams));
      },
    });

  return (
    <div className="flex flex-col gap-4">
      <EventPromptsNotice />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <NotificationFilters
          filter={filter}
          category={category}
          onFilterChange={(next) => setParam('unread', next === 'unread' ? '1' : null)}
          onCategoryChange={(next: NotificationCategory | 'all') =>
            setParam('category', next === 'all' ? null : next)
          }
        />
        <div className="flex flex-col gap-1 sm:items-end">
          <Button
            variant="outline"
            disabled={(unreadCount.data ?? 0) === 0 || markAll.isPending}
            aria-describedby="notifications-mark-all-hint"
            onClick={markAllRead}
          >
            <CheckCheckIcon aria-hidden="true" />
            {t('common.actions.markAllAsRead')}
          </Button>
          <p
            id="notifications-mark-all-hint"
            className="max-w-xs text-xs text-muted-foreground sm:text-right"
          >
            {t('notifications.list.markAllHint')}
          </p>
        </div>
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {!query.data
          ? ''
          : t(
              loadedMore ? 'notifications.filters.moreLoaded' : 'notifications.filters.resultCount',
              { count: rows.length },
            )}
      </p>

      {query.isPending ? (
        <ListSkeleton rows={6} />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          title={t('notifications.list.errorTitle')}
          onRetry={() => void query.refetch()}
          isRetrying={query.isRefetching}
        />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            variant="card"
            icon={SearchXIcon}
            title={t('notifications.list.noResultsTitle')}
            description={t('notifications.list.noResultsDescription')}
            action={
              <Button variant="outline" onClick={clearFilters}>
                {t('common.actions.clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            variant="card"
            icon={BellIcon}
            title={t('notifications.list.emptyTitle')}
            description={t('notifications.list.emptyDescription')}
          />
        )
      ) : (
        <div ref={listRef} className="flex flex-col gap-4">
          <NotificationList notifications={rows} />
          {hasMore ? (
            <Button variant="outline" className="self-center" onClick={showMore}>
              {t('common.actions.showMore')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * Notification centre (`/notifications`): list with All/Unread and category filters in the URL,
 * and a Preferences tab (`?tab=preferences`).
 */
export default function NotificationsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'preferences' ? 'preferences' : 'list';

  return (
    <PageStack>
      <PageHeader title={t('nav.notifications')} description={t('notifications.description')} />
      <ResponsiveTabs<Tab>
        label={t('notifications.tabs.label')}
        value={tab}
        onValueChange={(next) =>
          setParams(next === 'preferences' ? { tab: 'preferences' } : {}, { replace: true })
        }
        tabs={[
          { value: 'list', label: t('notifications.tabs.list'), content: <NotificationsListTab /> },
          {
            value: 'preferences',
            label: t('notifications.tabs.preferences'),
            content: <PreferencesPanel />,
          },
        ]}
      />
    </PageStack>
  );
}
