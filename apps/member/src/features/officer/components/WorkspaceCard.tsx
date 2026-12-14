import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { SectionCard } from '@/components/common/Section';
import { Badge } from '@/components/ui/badge';

import { useReportCount } from '../workspaceCounts';
import type { CountedCardId } from '../workspaceView';

export const CARD_ITEM_LIMIT = 3;

export interface WorkspaceItem {
  id: string;
  to: string;
  title: string;
  /** Why this item needs attention ("Returned for changes"); part of the link's name. */
  reason: string;
  /** BCP 47 tag of the title when it is not the interface language. */
  lang?: string;
}

export interface WorkspaceCardProps {
  id: CountedCardId;
  title: string;
  isPending: boolean;
  isError: boolean;
  error?: unknown;
  onRetry?: () => void;
  isRetrying?: boolean;
  /** Every open item; the card shows the first three. */
  items?: WorkspaceItem[];
  /** Overrides `items.length` (cards whose count is not a list). */
  count?: number;
  /** Footer link, shown when something is waiting. `label` receives the count. */
  footer: { to: string; label: string };
  /** Replaces the item list (the helpdesk card shows two counters). */
  children?: ReactNode;
}

/**
 * One workspace card: heading, count badge (text plus number), up to three items, a footer link,
 * and its own loading, error and empty states, so one failing source never blocks the others.
 */
export function WorkspaceCard({
  id,
  title,
  isPending,
  isError,
  error,
  onRetry,
  isRetrying,
  items = [],
  count: countOverride,
  footer,
  children,
}: WorkspaceCardProps) {
  const { t } = useTranslation();
  const failed = isError && !isPending;
  const count = countOverride ?? items.length;
  useReportCount(id, isPending ? undefined : failed ? null : count);

  const ready = !isPending && !failed;
  return (
    <SectionCard
      title={title}
      actions={
        ready && count > 0 ? (
          <Badge variant="warning">{t('officer.card.waiting', { count })}</Badge>
        ) : null
      }
      footer={
        ready && count > 0 ? (
          <Link
            to={footer.to}
            className="inline-flex min-h-6 items-center rounded-sm text-sm font-bold text-primary underline-offset-4 focus-ring hover:underline pointer-coarse:min-h-11"
          >
            {footer.label}
          </Link>
        ) : null
      }
    >
      {isPending ? (
        <ListSkeleton rows={2} />
      ) : failed ? (
        <ErrorState variant="inline" error={error} onRetry={onRetry} isRetrying={isRetrying} />
      ) : count === 0 ? (
        <p className="text-sm text-muted-foreground">{t('officer.card.empty')}</p>
      ) : (
        (children ?? (
          <ul className="flex flex-col divide-y">
            {items.slice(0, CARD_ITEM_LIMIT).map((item) => (
              <li key={item.id} className="py-2 first:pt-0 last:pb-0">
                <Link
                  to={item.to}
                  className="flex min-w-0 flex-col gap-0.5 rounded-sm focus-ring hover:underline pointer-coarse:min-h-11"
                >
                  <span lang={item.lang} className="truncate font-semibold">
                    {item.title}
                  </span>{' '}
                  <span className="text-sm text-muted-foreground">{item.reason}</span>
                </Link>
              </li>
            ))}
          </ul>
        ))
      )}
    </SectionCard>
  );
}
