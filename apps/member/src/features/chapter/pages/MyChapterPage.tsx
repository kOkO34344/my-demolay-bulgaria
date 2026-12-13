import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import { usePolicy, useSubject } from '@/auth';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PageStack } from '@/components/common/Section';
import {
  useChapter,
  useChapterSummaries,
  useChapters,
  useCurrentMember,
  useDirectory,
} from '@/data/hooks';
import { useLocalized } from '@/i18n/public';

import { ChapterDetails } from '../components/ChapterDetails';
import { ChapterDirectory } from '../components/ChapterDirectory';
import { ChapterLeaders } from '../components/ChapterLeaders';
import { ChapterSummaryPanel } from '../components/ChapterSummaryPanel';
import { ChapterSwitcher } from '../components/ChapterSwitcher';

/**
 * My Chapter. Shows the home chapter; people who can read several chapters get a switcher whose
 * choice lives in `?c=`. An unreadable `?c=` falls back to the home chapter.
 */
export default function MyChapterPage() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const policy = usePolicy();
  const subject = useSubject();
  const [params, setParams] = useSearchParams();
  const allowed = policy.can('chapter.read');

  // The selection belongs to the signed-in persona: switching persona resets it.
  const actor = subject?.userId ?? null;
  const previousActor = useRef(actor);
  useEffect(() => {
    if (previousActor.current !== actor) {
      previousActor.current = actor;
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.delete('c');
          return next;
        },
        { replace: true },
      );
    }
  }, [actor, setParams]);

  const me = useCurrentMember({ enabled: allowed });
  const summaries = useChapterSummaries({ enabled: allowed });
  const chapters = useChapters({ enabled: allowed });

  const readable = summaries.data ?? [];
  const requested = params.get('c');
  const home = me.data?.chapterId ?? null;
  const selected =
    requested && readable.some((s) => s.chapterId === requested)
      ? requested
      : home && readable.some((s) => s.chapterId === home)
        ? home
        : (readable[0]?.chapterId ?? null);

  const chapter = useChapter(selected, { enabled: allowed });
  const directory = useDirectory(selected, { enabled: allowed });

  if (!allowed) return <PermissionDenied />;

  const setSelected = (chapterId: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (chapterId === home) next.delete('c');
        else next.set('c', chapterId);
        return next;
      },
      { replace: true },
    );

  const failed = [me, summaries, chapter, directory].find((q) => q.isError);
  const loading =
    !failed &&
    (me.isPending || summaries.isPending || !selected || chapter.isPending || directory.isPending);
  const summary = readable.find((s) => s.chapterId === selected);
  const nameOf = (id: string) => {
    const found = chapters.data?.find((c) => c.id === id);
    const fromSummary = readable.find((s) => s.chapterId === id);
    return found ? text(found.name) : fromSummary ? text(fromSummary.name) : id;
  };

  return (
    <>
      <PageHeader
        title={chapter.data ? text(chapter.data.name) : t('nav.chapter')}
        description={t('chapter.description')}
        documentTitle={t('nav.chapter')}
      />
      <PageStack>
        {readable.length > 1 && selected ? (
          <ChapterSwitcher
            value={selected}
            options={readable.map((s) => ({ id: s.chapterId, label: nameOf(s.chapterId) }))}
            onChange={setSelected}
          />
        ) : null}
        {failed ? (
          <ErrorState
            error={failed.error}
            onRetry={() => {
              void me.refetch();
              void summaries.refetch();
              void chapter.refetch();
              void directory.refetch();
            }}
          />
        ) : loading || !chapter.data || !directory.data || !summary ? (
          <DetailSkeleton />
        ) : (
          <>
            <div className="grid gap-6 lg:grid-cols-[1fr_20rem] lg:items-start">
              <ChapterDetails chapter={chapter.data} />
              <ChapterSummaryPanel summary={summary} />
            </div>
            <ChapterLeaders leaders={chapter.data.leaders} />
            <ChapterDirectory key={selected} entries={directory.data} />
          </>
        )}
      </PageStack>
    </>
  );
}
