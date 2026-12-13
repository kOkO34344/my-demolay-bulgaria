import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { useEvents } from '@/data/hooks';
import { useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/**
 * Draft events the viewer can publish. A manager who may not approve sees the drafts they can edit
 * as "My drafts" instead.
 */
export function DraftEventsCard() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const f = useFormatters();
  const policy = usePolicy();
  const query = useEvents({ status: 'draft', includeUnpublished: true });
  const canApprove = policy.can('event.approve');
  const drafts = (query.data ?? []).filter(
    (event) =>
      event.status === 'draft' &&
      (canApprove ? policy.canPublishEvent(event) : policy.canManageEvent(event)),
  );
  const items: WorkspaceItem[] = drafts.map((event) => {
    const content = pick(event.translations);
    return {
      id: event.id,
      to: paths.eventEdit(event.id),
      title: content.value?.title ?? event.id,
      lang: content.lang,
      reason: `${t(canApprove ? 'officer.reasons.readyToPublish' : 'officer.reasons.draft')}, ${f.date(event.startsAt)}`,
    };
  });

  return (
    <WorkspaceCard
      id="draftEvents"
      title={t(canApprove ? 'officer.cards.draftEvents' : 'officer.cards.myDraftEvents')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.events({ tab: 'drafts' }),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
