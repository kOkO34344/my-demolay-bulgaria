import { BanIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';

import { usePolicy } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { PageStack } from '@/components/common/Section';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useChapters, useCurrentMember, useEvent } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { useChapterName } from '@/components/common/useChapterName';
import { AddEventForm } from '../components/AddEventForm';
import { EventEditor } from '../components/EventEditor';
import { EventStatusBar } from '../components/EventStatusBar';
import { prefillFromDay } from '../obligatoryPrefill';

/**
 * One page for both routes: /events/new (create) and /events/:eventId/edit (edit, publish, cancel).
 * The editor remounts when the status changes, so its validation follows the new status.
 */
export default function EventEditorPage() {
  const { t, i18n } = useTranslation();
  const { eventId } = useParams();
  const { pick } = useLocalized();
  const [params] = useSearchParams();
  const policy = usePolicy();
  const chapterName = useChapterName();
  const allowed = policy.canAccessRoute(eventId ? 'eventEdit' : 'eventCreate');
  const query = useEvent(eventId, { enabled: allowed });
  // The scope choices need the chapter list, and a new event defaults to the member's chapter.
  const chapters = useChapters({ enabled: allowed });
  const member = useCurrentMember({ enabled: allowed && !eventId });

  const backLink = eventId
    ? { to: paths.eventDetail(eventId), label: t('eventEditor.backToEvent') }
    : { to: paths.events(), label: t('events.detail.back') };
  const pageTitle = eventId ? t('shell.routes.eventEdit') : t('shell.routes.eventCreate');

  // `?day=<id>` pre-fills a new event for one of the seven obligatory days; unknown ids and edit mode ignore it.
  const prefill = eventId
    ? null
    : prefillFromDay(params.get('day'), (key, lng) => i18n.t(key, { lng }));

  if (!allowed) return <PermissionDenied />;

  if ((eventId && query.isPending) || chapters.isPending || (!eventId && member.isPending)) {
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} />
        <DetailSkeleton />
      </>
    );
  }
  // A member who may only add events reaches this route for their own events; any other event
  // (a draft, another member's) does not load for them, which is a permission answer, not an error.
  if (eventId && !policy.can('event.update') && (query.isError || !query.data)) {
    return <PermissionDenied />;
  }
  if ((eventId && (query.isError || !query.data)) || chapters.isError) {
    const failed = query.isError ? query : chapters;
    return (
      <>
        <PageHeader title={pageTitle} backLink={backLink} documentTitle={null} />
        <ErrorState
          error={failed.error}
          onRetry={() => void failed.refetch()}
          isRetrying={failed.isRefetching}
        />
      </>
    );
  }

  const event = eventId ? (query.data ?? null) : null;
  // The creator of a member-added event (not a manager) edits it in the member form (M2i): same form as adding, no scope.
  const creatorOnly =
    !!event &&
    event.status !== 'cancelled' &&
    !policy.canManageEvent(event) &&
    policy.canEditEvent(event);
  if (event && event.status !== 'cancelled' && !policy.canManageEvent(event) && !creatorOnly) {
    return <PermissionDenied />;
  }
  const title = event ? pick(event.translations).value?.title : null;

  return (
    <>
      <PageHeader
        title={pageTitle}
        documentTitle={title ? `${pageTitle}: ${title}` : pageTitle}
        backLink={backLink}
        meta={<EventStatusBar status={event?.status ?? 'draft'} isNew={!event} />}
      />
      <PageStack>
        {creatorOnly && event?.chapterId ? (
          <AddEventForm
            key={`${event.id}:${event.revision}`}
            chapterId={event.chapterId}
            chapterName={chapterName(event.chapterId) ?? ''}
            event={event}
          />
        ) : event?.status === 'cancelled' ? (
          <Alert variant="destructive">
            <BanIcon aria-hidden="true" />
            <AlertTitle>{t('events.detail.cancelledTitle')}</AlertTitle>
            <AlertDescription>
              {event.cancelledReason ? <p>{event.cancelledReason}</p> : null}
              <p className="mt-2">{t('eventEditor.cancelledReadOnly')}</p>
              <Button asChild variant="outline" className="mt-3">
                <Link to={paths.eventDetail(event.id)}>{t('eventEditor.backToEvent')}</Link>
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <EventEditor
            key={`${event?.id ?? 'new'}:${event?.status ?? 'draft'}`}
            event={event}
            chapters={chapters.data ?? []}
            defaultChapterId={member.data?.chapterId ?? null}
            prefill={prefill}
          />
        )}
      </PageStack>
    </>
  );
}
