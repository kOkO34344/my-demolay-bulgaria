import { EyeIcon, SparklesIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList } from '@/components/common/KeyValueList';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useEnrichmentList } from '@/data/hooks';
import type { ID } from '@/domain';

const PAGE_SIZE = 100;

/**
 * Looks the person's answers up page by page: each page is one audited read, and the next page is
 * fetched only when the answers were not on this one.
 */
function EnrichmentLookup({ personId, page }: { personId: ID; page: number }) {
  const { t } = useTranslation();
  const query = useEnrichmentList({ page, pageSize: PAGE_SIZE });
  if (query.isError)
    return (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} variant="section" />
    );
  if (!query.data) return <Skeleton className="h-24 w-full" />;
  const found = query.data.items.find((row) => row.personId === personId);
  if (!found) {
    if (page * PAGE_SIZE < query.data.total)
      return <EnrichmentLookup personId={personId} page={page + 1} />;
    return <p className="text-sm text-muted-foreground">{t('adminPeople.enrichment.none')}</p>;
  }
  const none = (
    <span className="text-muted-foreground">{t('adminPeople.enrichment.notAnswered')}</span>
  );
  return (
    <>
      <InfoNotice tone="info" role="status">
        {t('adminPeople.restricted.recorded')}
      </InfoNotice>
      {found.skippedAt && !found.completedAt ? (
        <p className="text-sm text-muted-foreground">{t('adminPeople.enrichment.skipped')}</p>
      ) : null}
      <KeyValueList
        layout="stacked"
        items={[
          {
            id: 'interests',
            label: t('adminPeople.enrichment.interests'),
            value: found.interestsText ?? none,
            wide: true,
          },
          {
            id: 'field',
            label: t('adminPeople.enrichment.field'),
            value: found.studyWorkField ?? none,
            wide: true,
          },
          {
            id: 'skills',
            label: t('adminPeople.enrichment.skills'),
            value: found.skillsToDevelop ?? none,
            wide: true,
          },
          {
            id: 'event',
            label: t('adminPeople.enrichment.event'),
            value: found.preferredEventType ?? none,
            wide: true,
          },
          {
            id: 'social',
            label: t('adminPeople.enrichment.social'),
            value:
              found.socialMedia.length > 0
                ? found.socialMedia.map((s) => `${s.network}: ${s.handle}`).join(', ')
                : none,
            wide: true,
          },
        ]}
      />
    </>
  );
}

/** The person's four onboarding answers and social media (`person.restricted.read`), on a press. */
export function EnrichmentSection({ personId }: { personId: ID }) {
  const { t } = useTranslation();
  const allowed = useCan('person.restricted.read');
  const [requested, setRequested] = useState(false);
  if (!allowed) return null;
  return (
    <section aria-labelledby="enrichment-heading" className="flex flex-col gap-3 border-t pt-4">
      <h3 id="enrichment-heading" className="flex items-center gap-2 text-base font-semibold">
        <SparklesIcon className="size-4" aria-hidden="true" />
        {t('adminPeople.enrichment.title')}
      </h3>
      {requested ? (
        <EnrichmentLookup personId={personId} page={1} />
      ) : (
        <>
          <InfoNotice tone="warning">{t('adminPeople.restricted.notice')}</InfoNotice>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => setRequested(true)}
          >
            <EyeIcon aria-hidden="true" />
            {t('adminPeople.enrichment.show')}
          </Button>
        </>
      )}
    </section>
  );
}
