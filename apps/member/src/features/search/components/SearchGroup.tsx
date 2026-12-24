import { SearchXIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { Section } from '@/components/common/Section';

export interface SearchGroupProps {
  title: string;
  state: 'loading' | 'error' | 'ready';
  error?: unknown;
  onRetry?: () => void;
  isRetrying?: boolean;
  /** Total matches (not only the ones shown). */
  total: number;
  /** The shown rows (`<li>`s). */
  children: ReactNode;
  seeAll?: { to: string; label: string };
  /** Hide the "none in this group" line (the page shows one empty state instead). */
  hideEmpty?: boolean;
}

/**
 * One result group: an h2 with the count, its rows, and a link to the owning screen. Loading, failure
 * and "no results" are per group, so one failing source never hides the others.
 */
export function SearchGroup({
  title,
  state,
  error,
  onRetry,
  isRetrying,
  total,
  children,
  seeAll,
  hideEmpty = false,
}: SearchGroupProps) {
  const { t } = useTranslation();
  const heading = state === 'ready' ? t('search.groups.heading', { title, count: total }) : title;
  return (
    <Section title={heading} headingLevel={2}>
      {state === 'loading' ? <ListSkeleton rows={2} /> : null}
      {state === 'error' ? (
        <ErrorState
          variant="inline"
          error={error}
          title={t('search.groups.errorTitle', { group: title })}
          onRetry={onRetry}
          isRetrying={isRetrying}
        />
      ) : null}
      {state === 'ready' && total === 0 && !hideEmpty ? (
        <EmptyState
          variant="compact"
          icon={SearchXIcon}
          title={t('search.groups.none', { group: title })}
        />
      ) : null}
      {state === 'ready' && total > 0 ? (
        <>
          <ul className="divide-y overflow-hidden rounded-lg border bg-card">{children}</ul>
          {seeAll ? (
            <Link
              to={seeAll.to}
              className="inline-flex min-h-6 w-fit items-center rounded-sm text-sm font-medium text-primary underline underline-offset-4 focus-ring"
            >
              {seeAll.label}
            </Link>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}
