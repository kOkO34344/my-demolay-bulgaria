import { PencilIcon, WavesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { DateTime } from '@/components/common/DateDisplay';
import { ErrorState } from '@/components/common/ErrorState';
import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList, type KeyValueItem } from '@/components/common/KeyValueList';
import { DetailSkeleton } from '@/components/common/LoadingSkeletons';
import { SideDrawer } from '@/components/common/SideDrawer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useEntityAudit, usePerson } from '@/data/hooks';
import type { ID } from '@/domain';
import type { PersonDetail } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';
import { useLocale, useLocalized } from '@/i18n/public';

import { auditActionLabel, renderAuditSummary, type AuditEntryLike } from '../../audit/auditView';
import { EnrichmentSection } from './EnrichmentSection';
import { ClaimStateBadge } from './ClaimStateBadge';
import { usePersonChapterLabel } from './usePersonChapterLabel';
import { RestrictedSection } from './RestrictedSection';

const orNull = (value: string | null | undefined) => (value && value.trim() ? value : null);

export interface PersonDrawerProps {
  /** The `?person=` id; null closes the drawer. */
  personId: ID | null;
  onClose: () => void;
  onEdit: (id: ID) => void;
  onAssignWave: (ids: ID[]) => void;
}

/** The person drawer: the core record (audited), then the restricted blocks for those allowed. */
export function PersonDrawer({ personId, onClose, onEdit, onAssignWave }: PersonDrawerProps) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const canManage = useCan('person.manage');
  const query = usePerson(personId);
  const person = query.data;

  return (
    <SideDrawer
      open={personId !== null}
      onOpenChange={(open) => !open && onClose()}
      title={person ? text(person.displayName) : t('adminPeople.drawer.title')}
      description={t('adminPeople.drawer.description')}
      meta={
        person ? (
          <div className="flex flex-wrap items-center gap-2">
            <ClaimStateBadge state={person.claimState} />
            {person.confirmFields.map((field) => (
              <Badge key={field} variant="outline">
                {t(`adminPeople.drawer.confirmFields.${field}`)}
              </Badge>
            ))}
          </div>
        ) : null
      }
      footer={
        person && canManage ? (
          <>
            <Button type="button" variant="outline" onClick={() => onAssignWave([person.id])}>
              <WavesIcon aria-hidden="true" />
              {t('adminPeople.drawer.assignWave')}
            </Button>
            <Button type="button" onClick={() => onEdit(person.id)}>
              <PencilIcon aria-hidden="true" />
              {t('adminPeople.drawer.edit')}
            </Button>
          </>
        ) : undefined
      }
    >
      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} variant="section" />
      ) : !person ? (
        <DetailSkeleton />
      ) : (
        <div className="flex flex-col gap-5">
          <CoreSection person={person} />
          <RestrictedSection key={`r-${person.id}`} personId={person.id} />
          {person.claimState === 'claimed' ? (
            <EnrichmentSection key={`e-${person.id}`} personId={person.id} />
          ) : null}
          <HistorySection personId={person.id} />
        </div>
      )}
    </SideDrawer>
  );
}

function CoreSection({ person }: { person: PersonDetail }) {
  const { t } = useTranslation();
  const chapterLabel = usePersonChapterLabel();
  const names = (
    n: PersonDetail['firstName'],
    m: PersonDetail['middleName'],
    l: PersonDetail['lastName'],
    lang: 'en' | 'bg',
  ) => [n[lang], m[lang], l[lang]].filter(Boolean).join(' ');

  const identity: KeyValueItem[] = [
    {
      id: 'nameEn',
      label: t('adminPeople.drawer.nameEn'),
      value: orNull(names(person.firstName, person.middleName, person.lastName, 'en')),
    },
    {
      id: 'nameBg',
      label: t('adminPeople.drawer.nameBg'),
      value: orNull(names(person.firstName, person.middleName, person.lastName, 'bg')),
    },
    {
      id: 'demId',
      label: t('adminPeople.columns.demId'),
      value: person.demId ?? t('adminPeople.noDemId'),
    },
    {
      id: 'type',
      label: t('adminPeople.columns.type'),
      value: t(labelKeys.memberType(person.memberType)),
    },
    { id: 'status', label: t('adminPeople.drawer.diStatus'), value: orNull(person.diStatus) },
    {
      id: 'advisor',
      label: t('adminPeople.drawer.advisorStatus'),
      value: orNull(person.advisorStatus),
    },
    { id: 'chapter', label: t('adminPeople.columns.chapter'), value: chapterLabel(person) },
    {
      id: 'wave',
      label: t('adminPeople.columns.wave'),
      value:
        person.wave === null
          ? t('adminPeople.noWave')
          : t('adminPeople.waveNumber', { wave: person.wave }),
    },
    {
      id: 'source',
      label: t('adminPeople.drawer.source'),
      value: t(`adminPeople.sources.${person.source}`),
    },
  ];
  const address = [person.addressLine, person.postalCode, person.city, person.country]
    .filter((part): part is string => !!part && part.trim() !== '')
    .join(', ');
  const contacts: KeyValueItem[] = [
    { id: 'email', label: t('common.labels.email'), value: orNull(person.email) },
    { id: 'phone', label: t('common.labels.phone'), value: orNull(person.phone) },
    { id: 'address', label: t('common.labels.address'), value: orNull(address) },
    {
      id: 'birth',
      label: t('common.labels.birthDate'),
      value: person.birthDate ? (
        <>
          <DateTime value={person.birthDate} format="date" />
          {person.birthDateSelfDeclared ? ` (${t('adminPeople.drawer.selfDeclared')})` : ''}
        </>
      ) : null,
    },
  ];
  const claim: KeyValueItem[] = [
    { id: 'sent', label: t('adminPeople.drawer.sentCount'), value: String(person.claimSendCount) },
    {
      id: 'lastSent',
      label: t('adminPeople.drawer.lastSent'),
      value: person.claimSentAt ? <DateTime value={person.claimSentAt} format="dateTime" /> : null,
    },
    {
      id: 'claimed',
      label: t('adminPeople.drawer.claimedAt'),
      value: person.claimedAt ? <DateTime value={person.claimedAt} format="dateTime" /> : null,
    },
  ];
  return (
    <>
      <KeyValueList items={identity} />
      <Block title={t('adminPeople.drawer.contacts')}>
        <KeyValueList items={contacts} />
      </Block>
      <Block title={t('adminPeople.drawer.positions')}>
        {person.positions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('adminPeople.drawer.noPositions')}</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {person.positions.map((p, index) => (
              <li key={`${p.title}-${index}`}>
                {p.title}
                {p.chapterCode ? ` (${p.chapterCode})` : ''}
                {p.since ? `, ${p.since}` : ''}
              </li>
            ))}
          </ul>
        )}
      </Block>
      <Block title={t('adminPeople.drawer.claim')}>
        <KeyValueList items={claim} />
        {person.corrections ? (
          <InfoNotice tone="warning" title={t('adminPeople.drawer.correctionTitle')}>
            {person.corrections}
          </InfoNotice>
        ) : null}
      </Block>
    </>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-t pt-4">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** The person's own audit history, for `audit.read.national` holders only. */
function HistorySection({ personId }: { personId: ID }) {
  const { t } = useTranslation();
  const { lang } = useLocale();
  const allowed = useCan('audit.read.national');
  const query = useEntityAudit('person', personId, { enabled: allowed });
  if (!allowed) return null;
  const entries = (query.data ?? []) as AuditEntryLike[];
  return (
    <Block title={t('adminPeople.drawer.history')}>
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('adminPeople.drawer.noHistory')}</p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-col">
              <span className="font-medium">{auditActionLabel(entry.action, t)}</span>
              <span className="text-muted-foreground">
                <DateTime value={entry.at} format="dateTime" /> ·{' '}
                {renderAuditSummary(entry.summary, t, lang)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
