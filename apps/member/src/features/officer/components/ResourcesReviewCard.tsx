import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { useResources } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { needsReview } from '../workspaceView';
import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** Documents with a translation that waits for review, limited to those the viewer may edit. */
export function ResourcesReviewCard() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const policy = usePolicy();
  const query = useResources();
  const items: WorkspaceItem[] = (query.data ?? [])
    .filter((resource) => needsReview(resource) && policy.canManageResource(resource, 'update'))
    .map((resource) => {
      const content = pick(resource.translations);
      const title = content.value?.title ?? resource.id;
      return {
        id: resource.id,
        to: paths.resources({ q: title }),
        title,
        lang: content.lang,
        reason: t('officer.reasons.translationReview'),
      };
    });

  return (
    <WorkspaceCard
      id="resourcesReview"
      title={t('officer.cards.resourcesReview')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.resources(),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
