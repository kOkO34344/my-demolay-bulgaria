import { useTranslation } from 'react-i18next';

import { useManagedPosts } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** Posts waiting for this viewer's decision (submissions and public sign-offs). */
export function AwaitingReviewCard() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const query = useManagedPosts({ awaitingMyReview: true });
  const items: WorkspaceItem[] = (query.data ?? []).map((post) => {
    const content = pick(post.translations);
    return {
      id: post.id,
      to: paths.contentEdit(post.id),
      title: content.value?.title ?? post.id,
      lang: content.lang,
      reason: t(
        post.status === 'submitted'
          ? 'officer.reasons.submittedForReview'
          : 'officer.reasons.publicSignOff',
      ),
    };
  });

  return (
    <WorkspaceCard
      id="awaitingReview"
      title={t('officer.cards.awaitingReview')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.content({ tab: 'review' }),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
