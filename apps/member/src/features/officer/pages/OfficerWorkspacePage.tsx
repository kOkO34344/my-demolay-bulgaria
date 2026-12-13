import { useCallback, useMemo, useState, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';

import { usePolicy } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { PageSkeleton } from '@/components/common/LoadingSkeletons';
import { PageHeader } from '@/components/common/PageHeader';
import { PermissionDenied } from '@/components/common/PermissionDenied';
import { useChapterName } from '@/components/common/useChapterName';
import { useCurrentMember } from '@/data/hooks';

import { AttendanceGapsCard } from '../components/AttendanceGapsCard';
import { AwaitingReviewCard } from '../components/AwaitingReviewCard';
import { ChapterGlance } from '../components/ChapterGlance';
import { DraftEventsCard } from '../components/DraftEventsCard';
import { HelpdeskQueueCard } from '../components/HelpdeskQueueCard';
import { InvitationsCard } from '../components/InvitationsCard';
import { MyPostsCard } from '../components/MyPostsCard';
import { NewAccountsCard } from '../components/NewAccountsCard';
import { QuickActions } from '../components/QuickActions';
import { ResourcesReviewCard } from '../components/ResourcesReviewCard';
import { WorkspaceCountsContext } from '../workspaceCounts';
import {
  totalAttention,
  visibleCards,
  type CountedCardId,
  type WorkspaceCardId,
  type WorkspaceCounts,
} from '../workspaceView';

const CARDS: Record<WorkspaceCardId, ComponentType> = {
  awaitingReview: AwaitingReviewCard,
  attendance: AttendanceGapsCard,
  draftEvents: DraftEventsCard,
  newAccounts: NewAccountsCard,
  resourcesReview: ResourcesReviewCard,
  invitations: InvitationsCard,
  helpdesk: HelpdeskQueueCard,
  myPosts: MyPostsCard,
  chapter: ChapterGlance,
};

/** What needs the officer's attention, as cards that each need their own permission. */
export default function OfficerWorkspacePage() {
  const { t } = useTranslation();
  const policy = usePolicy();
  const allowed = policy.canAccessRoute('officerWorkspace');
  const me = useCurrentMember({ enabled: allowed });
  const chapterName = useChapterName(allowed);
  const [counts, setCounts] = useState<WorkspaceCounts>({});

  const report = useCallback((id: CountedCardId, count: number | null | undefined) => {
    setCounts((previous) => {
      if (previous[id] === count) return previous;
      const next = { ...previous };
      if (count === undefined) delete next[id];
      else next[id] = count;
      return next;
    });
  }, []);

  const cards = useMemo(
    () =>
      visibleCards({
        can: (permission) => policy.can(permission),
        canInviteAnywhere: policy.canInviteAnywhere(),
      }),
    [policy],
  );

  if (!allowed) return <PermissionDenied variant="page" />;
  if (me.isPending) return <PageSkeleton variant="dashboard" />;

  const counted = cards.filter((id): id is CountedCardId => id !== 'chapter');
  const settled = counted.every((id) => counts[id] !== undefined);
  const caughtUp = settled && counted.length > 0 && counted.every((id) => counts[id] === 0);
  const total = totalAttention(counts);
  const chapter = chapterName(me.data?.chapterId);

  return (
    <WorkspaceCountsContext.Provider value={report}>
      <PageHeader
        title={t('officer.title')}
        description={
          chapter ? t('officer.description', { chapter }) : t('officer.descriptionGeneric')
        }
      />
      <p role="status" className="sr-only">
        {settled && counted.length > 0 ? t('officer.summary', { count: total }) : ''}
      </p>
      <QuickActions />
      {cards.length === 0 ? (
        <EmptyState
          variant="card"
          title={t('officer.noCards.title')}
          description={t('officer.noCards.description')}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {caughtUp ? (
            <p className="rounded-lg border bg-success-soft px-4 py-3 text-sm font-semibold text-success-soft-foreground">
              {t('officer.caughtUp')}
            </p>
          ) : null}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {cards.map((id) => {
              const Card = CARDS[id];
              return <Card key={id} />;
            })}
          </div>
        </div>
      )}
    </WorkspaceCountsContext.Provider>
  );
}
