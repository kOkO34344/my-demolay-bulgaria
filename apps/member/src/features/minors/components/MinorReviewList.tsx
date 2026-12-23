import { UsersIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { can, useSubject } from '@/auth';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { useMinorReviews } from '@/data/hooks';
import type { ID } from '@/domain';
import type { MinorReviewItem } from '@/domain/types/people';

import { parentCandidates, reviewCounts, scopeProblem, sortReviews } from '../minorReview';
import { DecisionDialog } from './DecisionDialog';
import { LinkParentDialog } from './LinkParentDialog';
import { MinorReviewCard } from './MinorReviewCard';

type Open = { kind: 'decide' | 'link'; childId: ID } | null;

/**
 * The pending minors with their parents. The counts sit in a live region; a decision returns focus
 * to the heading, because the decided card leaves the list.
 */
export function MinorReviewList() {
  const { t } = useTranslation();
  const subject = useSubject();
  const query = useMinorReviews();
  const [open, setOpen] = useState<Open>(null);
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusAfter = useRef(false);

  const items = useMemo(() => sortReviews(query.data ?? []), [query.data]);
  const counts = reviewCounts(items);
  const canVerifyIn = (chapterId: ID) => can(subject, 'account.verify', { chapterId });
  const current: MinorReviewItem | null = open
    ? (items.find((item) => item.childId === open.childId) ?? null)
    : null;

  useEffect(() => {
    if (focusAfter.current && !open) {
      focusAfter.current = false;
      heading.current?.focus();
    }
  }, [open, query.dataUpdatedAt]);

  const headingEl = (
    <h2
      ref={heading}
      tabIndex={-1}
      className="font-sans text-base font-bold outline-none focus-visible:underline"
    >
      {t('minors.heading')}
    </h2>
  );

  if (query.isPending) return <ListSkeleton rows={2} />;
  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        onRetry={() => void query.refetch()}
        isRetrying={query.isRefetching}
      />
    );
  }
  if (items.length === 0) {
    return (
      <>
        {headingEl}
        <EmptyState
          variant="card"
          icon={UsersIcon}
          title={t('minors.emptyTitle')}
          description={t('minors.emptyDescription')}
        />
      </>
    );
  }

  const start = (kind: 'decide' | 'link', childId: ID, from: HTMLElement) => {
    opener.current = from;
    setOpen({ kind, childId });
  };
  const close = () => setOpen(null);
  const done = () => {
    setOpen(null);
    focusAfter.current = true;
  };

  return (
    <>
      {headingEl}
      <p role="status" className="text-sm text-muted-foreground">
        {t('minors.summary', { count: counts.total, ready: counts.ready })}
      </p>
      <ul className="grid gap-3 lg:grid-cols-2">
        {items.map((item) => (
          <li key={item.childId} className="min-w-0">
            <MinorReviewCard
              item={item}
              problem={scopeProblem(canVerifyIn, item)}
              onReview={(from) => start('decide', item.childId, from)}
              onLinkParent={(from) => start('link', item.childId, from)}
            />
          </li>
        ))}
      </ul>
      {open?.kind === 'decide' && current ? (
        <DecisionDialog item={current} onClose={close} onDecided={done} openerRef={opener} />
      ) : null}
      {open?.kind === 'link' && current ? (
        <LinkParentDialog
          childId={current.childId}
          candidates={parentCandidates(items, current.childId)}
          excludeId={current.parentId}
          onClose={close}
          onLinked={done}
          openerRef={opener}
        />
      ) : null}
    </>
  );
}
