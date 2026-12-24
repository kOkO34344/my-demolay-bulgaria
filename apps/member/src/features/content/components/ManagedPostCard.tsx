import { GlobeIcon, HourglassIcon, ImageIcon, MessageSquareWarningIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { useSubject } from '@/auth';
import { AudienceBadge, StatusBadge } from '@/components/common/Badges';
import { DateTime } from '@/components/common/DateDisplay';
import { Badge } from '@/components/ui/badge';
import type { AnnouncementView } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

/**
 * A post in the management list: status, audience, author, last change, a returned post's note and
 * where it stands with the public site. The title link covers the card (one tab stop), as in the feed.
 */
export function ManagedPostCard({ post }: { post: AnnouncementView }) {
  const { t } = useTranslation();
  const subject = useSubject();
  const { pick, text } = useLocalized();
  const content = pick(post.translations);
  const title = content.value?.title || t('content.card.untitled');
  const returned = post.status === 'draft' && !!post.reviewNote;

  return (
    <article className="relative flex flex-col gap-2.5 rounded-lg border bg-card p-4 shadow-xs transition-colors focus-within:ring-2 focus-within:ring-ring hover:border-primary/40 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge kind="content" status={post.status} />
        {post.status === 'submitted' && post.authorId === subject?.userId ? (
          <Badge variant="outline">
            <HourglassIcon aria-hidden="true" />
            {t('content.card.waitingApproval')}
          </Badge>
        ) : null}
        {post.publicState === 'awaiting_adult' && post.status === 'published' ? (
          <Badge variant="warning">
            <HourglassIcon aria-hidden="true" />
            {t('content.public.awaiting_adult')}
          </Badge>
        ) : null}
        {post.publicState === 'approved' && post.status === 'published' ? (
          <Badge variant="success">
            <GlobeIcon aria-hidden="true" />
            {t('content.public.approved')}
          </Badge>
        ) : null}
        {post.publicMirror.requested && (post.status === 'draft' || post.status === 'submitted') ? (
          <Badge variant="outline">
            <GlobeIcon aria-hidden="true" />
            {t('content.public.requested')}
          </Badge>
        ) : null}
      </div>

      <h2 lang={content.lang} className="text-lg leading-snug">
        <Link
          to={paths.contentEdit(post.id)}
          className="outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
        >
          {title}
        </Link>
      </h2>

      {returned ? (
        <p className="flex items-start gap-2 text-sm">
          <MessageSquareWarningIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
          />
          <span>
            <span className="font-bold">
              {t('content.card.returnedBy', {
                name: post.reviewer ? text(post.reviewer.displayName) : '',
              })}
              :
            </span>{' '}
            <span className="line-clamp-2">{post.reviewNote}</span>
          </span>
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
        <span>{t('content.card.by', { name: text(post.author.displayName) })}</span>
        <span>
          {t('content.card.updated')} <DateTime value={post.updatedAt} format="relative" />
        </span>
        <AudienceBadge audience={post.audience} />
        {post.photos.length > 0 ? (
          <span className="inline-flex items-center gap-1">
            <ImageIcon aria-hidden="true" className="size-3.5" />
            {t('news.photoCount', { count: post.photos.length })}
          </span>
        ) : null}
      </div>
    </article>
  );
}
