import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmDialog, InfoNotice, SectionCard } from '@/components/common';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ConflictError, errorMessageKey } from '@/data/errors';
import { useApplyImport, useDiscardImport, useValidateImport } from '@/data/hooks';
import type { ID, SyncJobDetail, SyncResult } from '@/domain';

import { ExceptionList } from './ExceptionList';

export interface ImportReviewProps {
  detail: SyncJobDetail;
  /** The hash from the validation done right after upload; null after a reload. */
  planHash: string | null;
  onPlanHash: (planHash: string | null) => void;
  canManage: boolean;
  /** `integration.manage` and `system.manage`. */
  canApply: boolean;
  onApplied: (importId: ID, result: SyncResult) => void;
  onDiscarded: () => void;
}

/** Review of an open import: counts, exceptions, Apply and Discard. */
export function ImportReview({
  detail,
  planHash,
  onPlanHash,
  canManage,
  canApply,
  onApplied,
  onDiscarded,
}: ImportReviewProps) {
  const { t } = useTranslation();
  const { job, exceptions } = detail;
  const apply = useApplyImport();
  const validate = useValidateImport();
  const discard = useDiscardImport();
  const [stale, setStale] = useState(false);
  const [errorKey, setErrorKey] = useState<{ key: string; params: Record<string, unknown> } | null>(
    null,
  );

  const checkAgain = async () => {
    setErrorKey(null);
    try {
      const fresh = await validate.mutateAsync(job.id);
      onPlanHash(fresh.planHash);
      setStale(false);
    } catch (error) {
      setErrorKey(errorMessageKey(error));
    }
  };

  const doApply = async () => {
    setErrorKey(null);
    try {
      const hash = planHash ?? (await validate.mutateAsync(job.id)).planHash;
      onPlanHash(hash);
      const result = await apply.mutateAsync({ importId: job.id, planHash: hash });
      onApplied(job.id, result);
    } catch (error) {
      if (error instanceof ConflictError && error.messageKey === 'admin.errors.planStale') {
        onPlanHash(null);
        setStale(true);
        return;
      }
      throw error;
    }
  };

  const doDiscard = async () => {
    await discard.mutateAsync(job.id);
    onDiscarded();
  };

  const discardButton = canManage ? (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="outline">
          {t('registryImport.review.discard')}
        </Button>
      }
      title={t('registryImport.review.discardTitle')}
      description={t('registryImport.review.discardBody')}
      confirmLabel={t('registryImport.review.discard')}
      variant="destructive"
      onConfirm={doDiscard}
    />
  ) : null;

  if (job.status === 'staging') {
    return (
      <SectionCard
        title={t('registryImport.review.stagingTitle')}
        description={job.filename}
        headingLevel={2}
        actions={discardButton}
      >
        <InfoNotice tone="warning">{t('registryImport.review.stagingBody')}</InfoNotice>
      </SectionCard>
    );
  }

  const people = job.counts.imported + job.counts.updated;
  const figures: Array<{ id: string; label: string; value: number }> = [
    { id: 'imported', label: t('registryImport.review.imported'), value: job.counts.imported },
    { id: 'updated', label: t('registryImport.review.updated'), value: job.counts.updated },
    { id: 'unchanged', label: t('registryImport.review.unchanged'), value: job.counts.unchanged },
    { id: 'leaving', label: t('registryImport.review.leaving'), value: job.counts.deactivated },
  ];

  return (
    <SectionCard
      title={t('registryImport.review.title')}
      description={t('registryImport.review.description', {
        filename: job.filename,
        rows: job.rowCount,
      })}
      headingLevel={2}
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {figures.map((figure) => (
            <div key={figure.id} className="rounded-lg border bg-background p-3">
              <dt className="text-sm text-muted-foreground">{figure.label}</dt>
              <dd className="text-2xl font-semibold">{figure.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">{t('registryImport.review.skipped')}</p>

        <div className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{t('registryImport.review.exceptions')}</h3>
          <ExceptionList
            exceptions={exceptions}
            emptyText={t('registryImport.review.noExceptions')}
          />
        </div>

        {stale ? (
          <Alert variant="destructive">
            <AlertDescription className="flex flex-wrap items-center gap-3">
              <span>{t('registryImport.review.stale')}</span>
              {canManage ? (
                <Button type="button" size="sm" onClick={() => void checkAgain()}>
                  {t('registryImport.review.checkAgain')}
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        {errorKey ? (
          <Alert variant="destructive">
            <AlertDescription>{t(errorKey.key, errorKey.params)}</AlertDescription>
          </Alert>
        ) : null}

        {canManage && !canApply ? (
          <InfoNotice tone="info" role="status">
            {t('registryImport.review.waiting')}
          </InfoNotice>
        ) : null}

        {canManage ? (
          <div className="flex flex-wrap gap-2">
            {canApply ? (
              <ConfirmDialog
                trigger={
                  <Button type="button" disabled={stale}>
                    {t('registryImport.review.apply')}
                  </Button>
                }
                title={t('registryImport.review.applyTitle')}
                description={t('registryImport.review.applyBody', { count: people })}
                confirmLabel={t('registryImport.review.apply')}
                onConfirm={doApply}
              />
            ) : null}
            {discardButton}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
