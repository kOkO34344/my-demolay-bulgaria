import { useTranslation } from 'react-i18next';

import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { SectionCard } from '@/components/common/Section';
import { ChapterSummaryPanel } from '@/features/chapter/components/ChapterSummaryPanel';
import { useChapterSummaries, useCurrentMember } from '@/data/hooks';

/** The viewer's home chapter in numbers, through the chapter page's own panel and links. */
export function ChapterGlance() {
  const { t } = useTranslation();
  const me = useCurrentMember();
  const summaries = useChapterSummaries();
  const home = me.data?.chapterId ?? null;
  const summary = summaries.data?.find((s) => s.chapterId === home) ?? summaries.data?.[0];
  const isPending = me.isPending || summaries.isPending;
  const isError = me.isError || summaries.isError;

  if (summary && !isPending) return <ChapterSummaryPanel summary={summary} />;
  return (
    <SectionCard title={t('officer.cards.chapter')}>
      {isPending ? (
        <ListSkeleton rows={2} />
      ) : isError ? (
        <ErrorState
          variant="inline"
          error={me.error ?? summaries.error}
          onRetry={() => {
            void me.refetch();
            void summaries.refetch();
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('officer.card.empty')}</p>
      )}
    </SectionCard>
  );
}
