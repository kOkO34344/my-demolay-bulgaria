import { useTranslation } from 'react-i18next';

import { useManagedPosts } from '@/data/hooks';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { isReturnedPost } from '../workspaceView';
import { WorkspaceCard, type WorkspaceItem } from './WorkspaceCard';

/** The viewer's own posts that are not published yet: returned first, then drafts, then submitted. */
export function MyPostsCard() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const query = useManagedPosts({ authoredByMe: true });
  const open = (query.data ?? []).filter(
    (post) => post.status === 'draft' || post.status === 'submitted',
  );
  const rank = (post: (typeof open)[number]) =>
    isReturnedPost(post) ? 0 : post.status === 'draft' ? 1 : 2;
  const items: WorkspaceItem[] = [...open]
    .sort((a, b) => rank(a) - rank(b))
    .map((post) => {
      const content = pick(post.translations);
      return {
        id: post.id,
        to: paths.contentEdit(post.id),
        title: content.value?.title ?? post.id,
        lang: content.lang,
        reason: t(
          isReturnedPost(post)
            ? 'officer.reasons.returned'
            : post.status === 'draft'
              ? 'officer.reasons.draft'
              : 'officer.reasons.submitted',
        ),
      };
    });

  return (
    <WorkspaceCard
      id="myPosts"
      title={t('officer.cards.myPosts')}
      isPending={query.isPending}
      isError={query.isError}
      error={query.error}
      onRetry={() => void query.refetch()}
      isRetrying={query.isRefetching}
      items={items}
      footer={{
        to: paths.content({ tab: 'mine' }),
        label: t('officer.card.seeAll', { count: items.length }),
      }}
    />
  );
}
