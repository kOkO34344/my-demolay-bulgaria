import { useChapter, useEvents } from '@/data/hooks';
import type { ChapterSummary, ID } from '@/domain';

/**
 * The counts every reader of a chapter may see, without `chapter_summaries` (which the database
 * refuses without `chapter.directory.read`, PT403): the chapter itself (active member count and
 * leaders) plus the upcoming chapter events it lists (decision 32). The restricted fields stay null.
 */
export function useChapterCounts(chapterId: ID | null | undefined, enabled: boolean) {
  const active = enabled && !!chapterId;
  const chapter = useChapter(chapterId, { enabled: active });
  const upcoming = useEvents(
    { when: 'upcoming', scope: 'chapter', chapterId: chapterId ?? undefined },
    { enabled: active },
  );
  const summary: ChapterSummary | undefined =
    chapter.data && upcoming.data
      ? {
          chapterId: chapter.data.id,
          name: chapter.data.name,
          status: chapter.data.status,
          memberCount: chapter.data.memberCount,
          activeMemberCount: chapter.data.memberCount,
          leaderCount: chapter.data.leaders.length,
          upcomingEventCount: upcoming.data.length,
          publishedAnnouncementCount30d: null,
          pendingApprovalCount: null,
          lastActivityAt: null,
        }
      : undefined;
  return { summary, queries: [chapter, upcoming] as const };
}
