import { CircleCheckIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailSkeleton, ListSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { useChapterName } from '@/components/common/useChapterName';
import { useEvent, useEventPrompts } from '@/data/hooks';
import type { EventPrompt } from '@/domain';
import { useFormatters, useLocale } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { PlaceholderFillForm } from '../components/PlaceholderFillForm';
import { nextPrompt, promptTitle } from '../placeholderView';

function PromptList({ items }: { items: EventPrompt[] }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const { date } = useFormatters();
  const chapterName = useChapterName();
  return (
    <ul aria-label={t('eventsOpen.fill.listLabel')} className="flex flex-col gap-3">
      {items.map((item) => (
        <li
          key={item.eventId}
          className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium" lang={lang}>
              {promptTitle(item, lang) ?? t('eventsOpen.card.untitled')}
            </p>
            <p className="text-sm text-muted-foreground">
              {date(item.startsAt)}
              {' · '}
              {item.chapterId ? chapterName(item.chapterId) : t('eventsOpen.fill.nationalLabel')}
            </p>
          </div>
          <Button asChild variant="outline" className="sm:shrink-0">
            <Link to={`${paths.eventsFill()}?e=${item.eventId}`}>
              {t('eventsOpen.fill.openOne')}
            </Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}

function SelectedPlaceholder({ eventId, items }: { eventId: string; items: EventPrompt[] }) {
  const { t } = useTranslation();
  const [, setParams] = useSearchParams();
  const query = useEvent(eventId);

  const go = (id: string | null) =>
    setParams(id ? new URLSearchParams({ e: id }) : new URLSearchParams(), { replace: true });
  const moveOn = () => go(nextPrompt(items, eventId)?.eventId ?? null);

  if (query.isPending) return <DetailSkeleton />;
  if (query.isError || !query.data) {
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isRefetching}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button asChild variant="ghost" size="sm">
          <Link to={paths.eventsFill()} replace>
            {t('eventsOpen.fill.backToList')}
          </Link>
        </Button>
      </div>
      <PlaceholderFillForm event={query.data} onDone={moveOn} onNext={moveOn} />
    </div>
  );
}

/**
 * `/events/fill`: the placeholder events an officer may complete, as cards (a phone first). `?e=<eventId>` opens one in
 * the form. After a save the next one opens; when none is left the list says so.
 */
export default function EventsFillPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const [params] = useSearchParams();
  const allowed = policy.canAccessRoute('eventsFill');
  const prompts = useEventPrompts({ enabled: allowed });
  const selected = params.get('e');
  const backLink = { to: paths.home(), label: t('nav.home') };

  if (!allowed) return <PermissionDenied />;
  return (
    <>
      <PageHeader
        title={t('shell.routes.eventsFill')}
        description={t('eventsOpen.fill.description')}
        backLink={backLink}
      />
      <PageStack>
        {prompts.isPending ? (
          <ListSkeleton rows={3} />
        ) : prompts.isError ? (
          <ErrorState
            error={prompts.error}
            onRetry={() => void prompts.refetch()}
            isRetrying={prompts.isRefetching}
          />
        ) : selected ? (
          <SelectedPlaceholder eventId={selected} items={prompts.data.items} />
        ) : prompts.data.items.length === 0 ? (
          <EmptyState variant="card" icon={CircleCheckIcon} title={t('eventsOpen.fill.empty')} />
        ) : (
          <PromptList items={prompts.data.items} />
        )}
      </PageStack>
    </>
  );
}
