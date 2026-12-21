import { useTranslation } from 'react-i18next';

import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { SectionCard } from '@/components/common/Section';
import { ChapterSummaryPanel } from '@/features/chapter/components/ChapterSummaryPanel';
import { usePolicy } from '@/auth';
import { useChapterCounts } from '@/features/chapter/lib/useChapterCounts';
import { useChapterSummaries, useCurrentMember } from '@/data/hooks';

/** The viewer's home chapter in numbers, through the chapter page's own panel and links. */
export function ChapterGlance() {
  const { t } = useTranslation();
  const me = useCurrentMember();
  // `chapter_summaries` needs `chapter.directory.read`; others get the counts every reader may see.
  const hasSummaries = usePolicy().can('chapter.directory.read');
  const summaries = useChapterSummaries({ enabled: hasSummaries });
  const home = me.data?.chapterId ?? null;
  const derived = useChapterCounts(home, !hasSummaries);
  const countQueries = hasSummaries ? [summaries] : derived.queries;
  const summary = hasSummaries
    ? (summaries.data?.find((s) => s.chapterId === home) ?? summaries.data?.[0])
    : derived.summary;
  const isPending = me.isPending || countQueries.some((q) => q.isPending);
  const isError = me.isError || countQueries.some((q) => q.isError);

  if (summary && !isPending) return <ChapterSummaryPanel summary={summary} />;
  return (
    <SectionCard title={t('officer.cards.chapter')}>
      {isPending ? (
        <ListSkeleton rows={2} />
      ) : isError ? (
        <ErrorState
          variant="inline"
          error={me.error ?? countQueries.find((q) => q.isError)?.error}
          onRetry={() => {
            void me.refetch();
            for (const query of countQueries) void query.refetch();
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('officer.card.empty')}</p>
      )}
    </SectionCard>
  );
}
