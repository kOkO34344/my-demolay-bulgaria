import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { AudienceBadge } from '@/components/common/Badges';
import { DateTime } from '@/components/common/DateDisplay';
import type { AnnouncementView } from '@/domain';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

/** One news result: title (the link), summary snippet, date and audience. No author, no photo. */
export function PostResult({ post }: { post: AnnouncementView }) {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const content = pick(post.translations);
  return (
    <li className="flex min-w-0 flex-col gap-1 px-4 py-3">
      <Link
        to={paths.newsDetail(post.id)}
        lang={content.lang}
        className="w-fit max-w-full rounded-sm font-semibold break-words underline-offset-4 focus-ring hover:underline"
      >
        {content.value?.title}
      </Link>
      {content.value?.summary ? (
        <p lang={content.lang} className="line-clamp-2 text-sm text-muted-foreground">
          {content.value.summary}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>
          <span className="sr-only">{t('search.result.published')}: </span>
          <DateTime value={post.publishedAt ?? post.updatedAt} format="date" />
        </span>
        <AudienceBadge audience={post.audience} />
      </div>
    </li>
  );
}
