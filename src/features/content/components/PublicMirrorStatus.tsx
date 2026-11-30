import { GlobeIcon, HourglassIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { AnnouncementView } from '@/domain';
import { useLocalized } from '@/i18n/public';

/**
 * Where the saved post stands with the public news page, in words: it goes public when published,
 * it waits for an adult (author under 18), or it is on the public site and who approved it.
 */
export function PublicMirrorStatus({ post }: { post: AnnouncementView }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  if (post.status === 'archived') return null;

  if (post.status === 'published' && post.publicState === 'awaiting_adult') {
    return (
      <p className="flex items-start gap-2 text-sm font-medium" role="status">
        <HourglassIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        {t('content.editor.publicMirror.state.awaiting_adult')}
      </p>
    );
  }
  if (post.status === 'published' && post.publicState === 'approved') {
    return (
      <p className="flex items-start gap-2 text-sm font-medium" role="status">
        <GlobeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
        {post.publicApprover
          ? t('content.editor.publicMirror.state.approved', {
              name: text(post.publicApprover.displayName),
            })
          : t('content.editor.publicMirror.state.approvedPending')}
      </p>
    );
  }
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground" role="status">
      <GlobeIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {t('content.editor.publicMirror.state.requested')}
    </p>
  );
}
