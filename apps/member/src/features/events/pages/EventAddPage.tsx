import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { useChapterName } from '@/components/common/useChapterName';
import { useCurrentMember } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { AddEventForm } from '../components/AddEventForm';

/**
 * `/events/add`: a member adds an event to the own chapter's calendar (M2i.5). The route guard already needs
 * `event.add`; the form fixes the chapter to the member's own.
 */
export default function EventAddPage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const allowed = policy.canAccessRoute('eventAdd');
  const member = useCurrentMember({ enabled: allowed });
  const chapterName = useChapterName();
  const backLink = { to: paths.events(), label: t('events.detail.back') };

  if (!allowed) return <PermissionDenied />;
  if (member.isPending) {
    return (
      <>
        <PageHeader title={t('eventsOpen.title')} backLink={backLink} />
        <DetailSkeleton />
      </>
    );
  }
  if (member.isError || !member.data) {
    return (
      <>
        <PageHeader title={t('eventsOpen.title')} backLink={backLink} />
        <ErrorState
          error={member.error}
          onRetry={() => void member.refetch()}
          isRetrying={member.isRefetching}
        />
      </>
    );
  }
  const chapterId = member.data.chapterId;
  return (
    <>
      <PageHeader
        title={t('eventsOpen.title')}
        description={t('eventsOpen.add.description')}
        backLink={backLink}
      />
      <AddEventForm chapterId={chapterId} chapterName={chapterName(chapterId) ?? ''} />
    </>
  );
}
