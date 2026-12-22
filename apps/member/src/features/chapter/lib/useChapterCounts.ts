import { useChapter, useEvents } from '@/data/hooks';
import type { ChapterSummary, ID } from '@/domain';

/**
 * The counts every reader of a chapter may see, without `chapter_summaries` (which the database
 * refuses without `chapter.directory.read`, PT403): the chapter itself (active member count and
 * leaders) plus the upcoming chapter events it lists (decision 32). The restricted fields stay
 * null. The event count is `null` until the list is read (and stays so when it cannot be), so a
 * slow or refused event list never blocks the page.
 */
export function useChapterCounts(chapterId: ID | null | undefined, enabled: boolean) {
  const active = enabled && !!chapterId;
  const chapter = useChapter(chapterId, { enabled: active });
  const upcoming = useEvents(
    { when: 'upcoming', scope: 'chapter', chapterId: chapterId ?? undefined },
    { enabled: active, retry: false },
  );
  const summary: ChapterSummary | undefined = chapter.data
    ? {
        chapterId: chapter.data.id,
        name: chapter.data.name,
        status: chapter.data.status,
        memberCount: chapter.data.memberCount,
        activeMemberCount: chapter.data.memberCount,
        leaderCount: chapter.data.leaders.length,
        // The list keeps cancelled events; `chapter_summaries` counts published ones only.
        upcomingEventCount: upcoming.data
          ? upcoming.data.filter((event) => event.status === 'published').length
          : null,
        publishedAnnouncementCount30d: null,
        pendingApprovalCount: null,
        lastActivityAt: null,
      }
    : undefined;
  return { summary, queries: [chapter] as const };
}
