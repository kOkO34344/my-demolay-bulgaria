import { useTranslation } from 'react-i18next';

import { AudienceBadge } from '@/components/common/Badges';
import { PlainTextBody, TranslationFallbackNote } from '@/components/common/PlainTextBody';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Section } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import { useSubject } from '@/auth';
import type { AnnouncementView } from '@/domain';
import { normalizeAudience, owningChapterId } from '@/domain/rules/announcements';
import { PostCard } from '@/features/news/components/PostCard';
import { PostPhotos } from '@/features/news/components/PostPhotos';
import { useLocalized } from '@/i18n/public';
import { clock } from '@/lib/clock';

import { toInput, type PostFormValues } from '../postForm';

/** The unsaved form as members would see it: as a feed card and on the post's own page. */
export function PostPreviewDialog({
  open,
  onOpenChange,
  values,
  post,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  values: PostFormValues;
  post: AnnouncementView | null;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const subject = useSubject();
  if (!open) return null;

  const input = toInput(values);
  const audience = normalizeAudience(input.audience);
  const now = clock.nowIso();
  const preview: AnnouncementView = {
    id: post?.id ?? 'preview',
    status: 'published',
    audience,
    chapterId: owningChapterId(audience),
    pinned: input.pinned,
    translations: input.translations,
    translationStatus: post?.translationStatus ?? { en: 'missing', bg: 'missing' },
    authorId: post?.authorId ?? subject?.userId ?? '',
    createdAt: post?.createdAt ?? now,
    updatedAt: now,
    submittedAt: null,
    publishedAt: post?.publishedAt ?? now,
    archivedAt: null,
    reviewerId: null,
    reviewNote: null,
    attachments: input.attachments,
    relatedIds: input.relatedIds,
    photos: input.photos,
    publicMirror: { requested: input.publicMirror, approvedBy: null, approvedAt: null },
    author: post?.author ?? {
      id: subject?.userId ?? '',
      displayName: { en: '', bg: '' },
      avatarUrl: null,
    },
    reviewer: null,
    chapterName: post?.chapterName ?? null,
    isRead: true,
    publicState: 'off',
    publicApprover: null,
    canApprovePublic: false,
  };
  const content = pick(preview.translations);

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('content.editor.preview.title')}
      description={t('content.editor.preview.description')}
      size="lg"
      footer={<Button onClick={() => onOpenChange(false)}>{t('common.actions.close')}</Button>}
    >
      <div className="flex flex-col gap-6">
        <Section title={t('content.editor.preview.feed')} headingLevel={3}>
          {/* Inert: the card's link points at a page that doesn't exist yet. */}
          <div inert>
            <PostCard post={preview} headingLevel={3} />
          </div>
        </Section>
        <Section title={t('content.editor.preview.page')} headingLevel={3}>
          <article className="flex flex-col gap-4">
            {content.value?.title ? (
              <p lang={content.lang} className="font-heading text-2xl leading-snug font-semibold">
                {content.value.title}
              </p>
            ) : null}
            <AudienceBadge audience={audience} />
            {content.isFallback ? <TranslationFallbackNote shownLang={content.lang} /> : null}
            {content.value?.summary ? (
              <p lang={content.lang} className="font-heading text-lg leading-relaxed">
                {content.value.summary}
              </p>
            ) : null}
            <PostPhotos photos={preview.photos} />
            <PlainTextBody text={content.value?.body} lang={content.lang} />
          </article>
        </Section>
      </div>
    </ResponsiveDialog>
  );
}
