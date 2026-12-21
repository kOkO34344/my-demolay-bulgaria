import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { usePolicy } from '@/auth';
import { DateTime } from '@/components/common/DateDisplay';
import { KeyValueList } from '@/components/common/KeyValueList';
import { SectionCard } from '@/components/common/Section';
import { Button } from '@/components/ui/button';
import type { ChapterSummary } from '@/domain';
import { useFormatters } from '@/i18n/public';
import { paths } from '@/lib/routes';

/**
 * Counts for the chapter. Every reader sees members, leaders and upcoming events; the operational
 * rows appear only when the repository returned them (they are `null` for ordinary members).
 */
export function ChapterSummaryPanel({ summary }: { summary: ChapterSummary }) {
  const { t } = useTranslation();
  const f = useFormatters();
  const policy = usePolicy();
  const showRoster = policy.canAccessRoute('members');
  const showEdit = policy.canAccessRoute('adminChapters');

  return (
    <SectionCard
      title={t('chapter.summary.title')}
      footer={
        <>
          <Button asChild variant="outline" size="sm">
            <Link to={paths.events()}>{t('chapter.summary.viewEvents')}</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={paths.news()}>{t('chapter.summary.viewNews')}</Link>
          </Button>
          {showRoster ? (
            <Button asChild variant="outline" size="sm">
              <Link to={paths.members()}>{t('chapter.summary.openRoster')}</Link>
            </Button>
          ) : null}
          {showEdit ? (
            <Button asChild variant="outline" size="sm">
              <Link to={paths.adminSection('chapters')}>{t('chapter.summary.editChapter')}</Link>
            </Button>
          ) : null}
        </>
      }
    >
      <KeyValueList
        items={[
          {
            id: 'members',
            label: t('chapter.summary.members'),
            value: f.number(summary.activeMemberCount),
          },
          {
            id: 'leaders',
            label: t('chapter.summary.leaders'),
            value: f.number(summary.leaderCount),
          },
          {
            id: 'events',
            label: t('chapter.summary.upcomingEvents'),
            value:
              summary.upcomingEventCount === null ? null : f.number(summary.upcomingEventCount),
            hidden: summary.upcomingEventCount === null,
          },
          {
            id: 'total',
            label: t('chapter.summary.totalAccounts'),
            value: f.number(summary.memberCount),
            hidden: summary.pendingApprovalCount === null,
          },
          {
            id: 'pending',
            label: t('chapter.summary.pendingApprovals'),
            value:
              summary.pendingApprovalCount === null ? null : f.number(summary.pendingApprovalCount),
            hidden: summary.pendingApprovalCount === null,
          },
          {
            id: 'posts',
            label: t('chapter.summary.postsLast30'),
            value:
              summary.publishedAnnouncementCount30d === null
                ? null
                : f.number(summary.publishedAnnouncementCount30d),
            hidden: summary.publishedAnnouncementCount30d === null,
          },
          {
            id: 'activity',
            label: t('chapter.summary.lastActivity'),
            value: summary.lastActivityAt ? (
              <DateTime value={summary.lastActivityAt} format="relative" />
            ) : null,
            hidden: summary.lastActivityAt === null,
          },
        ]}
      />
    </SectionCard>
  );
}
