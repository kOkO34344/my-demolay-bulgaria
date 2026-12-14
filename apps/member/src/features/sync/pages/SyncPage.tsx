import { useState } from 'react';
import { useSearchParams } from 'react-router';

import { useCan } from '@/auth';
import { ErrorState, PageStack } from '@/components/common';
import { ListSkeleton } from '@/components/common/LoadingSkeletons';
import { useSyncJob, useSyncJobs } from '@/data/hooks';
import {
  OPEN_SYNC_JOB_STATUSES,
  SYNC_EXCEPTION_KINDS,
  type ID,
  type SyncExceptionKind,
  type SyncExceptionStatus,
} from '@/domain';

import {
  ExceptionsQueue,
  type ExceptionKindFilter,
  type ExceptionStatusFilter,
} from '../components/ExceptionsQueue';
import { ImportHistory } from '../components/ImportHistory';
import { ImportResult } from '../components/ImportResult';
import { ImportReview } from '../components/ImportReview';
import { ImportStatusCard } from '../components/ImportStatusCard';
import { ImportUploader } from '../components/ImportUploader';

const STATUSES: ReadonlyArray<SyncExceptionStatus | 'all'> = ['open', 'resolved', 'ignored', 'all'];

/**
 * Registry import (rendered inside AdminLayout, which owns the page h1 and the section tabs, so
 * this page starts at h2). One open import at a time: uploader, then review, then the result.
 */
export default function SyncPage() {
  const [params, setParams] = useSearchParams();
  const canManage = useCan('integration.manage');
  const canSystem = useCan('system.manage');
  const jobs = useSyncJobs();
  // The hash of the plan the browser just validated (never persisted; null after a reload).
  const [planHash, setPlanHash] = useState<string | null>(null);
  // True while the uploader sends rows: the import it created is open, but the uploader stays.
  const [sending, setSending] = useState(false);

  const open = jobs.data?.find((job) => OPEN_SYNC_JOB_STATUSES.some((s) => s === job.status));
  const selectedParam = params.get('import');
  const reviewId = sending ? null : (open?.id ?? null);
  const resultId = selectedParam && selectedParam !== reviewId ? selectedParam : null;

  const review = useSyncJob(reviewId);
  const result = useSyncJob(resultId);

  const statusParam = params.get('exceptions');
  const kindParam = params.get('kind');
  const status: ExceptionStatusFilter = STATUSES.find((s) => s === statusParam) ?? 'open';
  const kind: ExceptionKindFilter =
    SYNC_EXCEPTION_KINDS.find((k): k is SyncExceptionKind => k === kindParam) ?? 'all';

  const select = (id: ID | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (id) next.set('import', id);
        else next.delete('import');
        return next;
      },
      { replace: true },
    );

  const setFilters = (next: { status?: ExceptionStatusFilter; kind?: ExceptionKindFilter }) =>
    setParams(
      (current) => {
        const copy = new URLSearchParams(current);
        if (next.status) copy.set('exceptions', next.status);
        if (next.kind) {
          if (next.kind === 'all') copy.delete('kind');
          else copy.set('kind', next.kind);
        }
        return copy;
      },
      { replace: true },
    );

  if (jobs.isError) {
    return <ErrorState error={jobs.error} onRetry={() => void jobs.refetch()} />;
  }

  return (
    <PageStack>
      <ImportStatusCard />

      {jobs.isLoading ? (
        <ListSkeleton rows={2} />
      ) : reviewId ? (
        review.data ? (
          <ImportReview
            detail={review.data}
            planHash={planHash}
            onPlanHash={setPlanHash}
            canManage={canManage}
            canApply={canManage && canSystem}
            onApplied={(importId) => {
              setPlanHash(null);
              select(importId);
            }}
            onDiscarded={() => {
              setPlanHash(null);
              select(null);
            }}
          />
        ) : review.isError ? (
          <ErrorState error={review.error} onRetry={() => void review.refetch()} variant="inline" />
        ) : (
          <ListSkeleton rows={2} />
        )
      ) : (
        <ImportUploader
          canManage={canManage}
          onBusyChange={setSending}
          onValidated={(importId, hash) => {
            setPlanHash(hash);
            select(null);
            void importId;
          }}
        />
      )}

      {resultId ? (
        result.data ? (
          <ImportResult detail={result.data} />
        ) : result.isError ? (
          <ErrorState error={result.error} onRetry={() => void result.refetch()} variant="inline" />
        ) : (
          <ListSkeleton rows={2} />
        )
      ) : null}

      <ImportHistory selectedId={resultId ?? reviewId} onSelect={(id) => select(id)} />
      <ExceptionsQueue
        status={status}
        kind={kind}
        onFilterChange={setFilters}
        canManage={canManage}
      />
    </PageStack>
  );
}
