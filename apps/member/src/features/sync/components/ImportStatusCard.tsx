import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { DateTime, ErrorState, SectionCard, StatusBadge } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { useIntegrationStatus } from '@/data/hooks';
import { useFormatters } from '@/i18n/public';

/** Last import, registry size, open exceptions and the "never creates accounts" note. */
export function ImportStatusCard() {
  const { t } = useTranslation();
  const { number } = useFormatters();
  const status = useIntegrationStatus();

  return (
    <SectionCard title={t('registryImport.status.title')} headingLevel={2}>
      {status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} variant="inline" />
      ) : !status.data ? (
        <div role="status" aria-label={t('common.states.loading')} className="flex flex-col gap-2">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-5 w-1/3" />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">{t('registryImport.status.last')}</dt>
              <dd className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {status.data.lastImportAt ? (
                  <>
                    <DateTime value={status.data.lastImportAt} format="dateTime" />
                    {status.data.lastImportStatus ? (
                      <StatusBadge kind="sync" status={status.data.lastImportStatus} />
                    ) : null}
                  </>
                ) : (
                  t('registryImport.status.never')
                )}
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">
                {t('registryImport.status.members')}
              </dt>
              <dd className="text-sm font-medium">{number(status.data.importedMemberCount)}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-muted-foreground">
                {t('registryImport.status.exceptions')}
              </dt>
              <dd className="text-sm font-medium">
                {number(status.data.openExceptionCount)}
                {status.data.openExceptionCount > 0 ? (
                  <>
                    {' · '}
                    <Link
                      to="?exceptions=open#registry-exceptions"
                      className="touch-hitbox underline underline-offset-2"
                    >
                      {t('registryImport.status.viewExceptions')}
                    </Link>
                  </>
                ) : null}
              </dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">{t('registryImport.status.note')}</p>
        </div>
      )}
    </SectionCard>
  );
}
