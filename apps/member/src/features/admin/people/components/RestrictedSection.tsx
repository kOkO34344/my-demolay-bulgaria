import { EyeIcon, LockKeyholeIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCan } from '@/auth';
import { ErrorState } from '@/components/common/ErrorState';
import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList, type KeyValueItem } from '@/components/common/KeyValueList';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { usePersonRestricted } from '@/data/hooks';
import type { ID } from '@/domain';
import type { PersonRestricted } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';

const present = (value: string | null | undefined): string | null =>
  value && value.trim() ? value : null;

const list = (values: readonly string[]): string | null =>
  values.length > 0 ? values.join(', ') : null;

function stringify(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : JSON.stringify(value);
}

function itemsOf(data: PersonRestricted, t: (key: string) => string): KeyValueItem[] {
  const parent = (name: string | null, status: PersonRestricted['parent1Status']) =>
    name || status ? (
      <>
        {name}
        {status ? ` (${t(labelKeys.parentStatus(status))})` : null}
      </>
    ) : null;
  const items: KeyValueItem[] = [
    {
      id: 'belief',
      label: t('adminPeople.restricted.belief'),
      value: present(data.beliefAnswer),
      wide: true,
    },
    {
      id: 'mason',
      label: t('adminPeople.restricted.mason'),
      value:
        data.isMason === null ? null : t(data.isMason ? 'common.labels.yes' : 'common.labels.no'),
    },
    { id: 'sponsors', label: t('adminPeople.restricted.sponsors'), value: list(data.sponsorNames) },
    {
      id: 'lodge',
      label: t('adminPeople.restricted.lodge'),
      value: list([data.sponsorLodge, data.sponsorLodgeTown].filter((v): v is string => !!v)),
    },
    {
      id: 'parent1',
      label: t('adminPeople.restricted.parent1'),
      value: parent(data.parent1Name, data.parent1Status),
    },
    {
      id: 'parent2',
      label: t('adminPeople.restricted.parent2'),
      value: parent(data.parent2Name, data.parent2Status),
    },
    {
      id: 'employer',
      label: t('adminPeople.restricted.employer'),
      value: present(data.employerName),
    },
    { id: 'job', label: t('adminPeople.restricted.jobTitle'), value: present(data.jobTitle) },
    {
      id: 'employerCity',
      label: t('adminPeople.restricted.employerCity'),
      value: present(data.employerCity),
    },
    { id: 'spouse', label: t('adminPeople.restricted.spouse'), value: present(data.spouseName) },
    {
      id: 'spouseJob',
      label: t('adminPeople.restricted.spouseJob'),
      value: present(data.spouseJob),
    },
    {
      id: 'children',
      label: t('adminPeople.restricted.children'),
      value: list(data.children.map((c) => (c.birthYear ? `${c.name} (${c.birthYear})` : c.name))),
      wide: true,
    },
    {
      id: 'degrees',
      label: t('adminPeople.restricted.degreeDates'),
      value: list(data.degreeDates.map((d) => `${d.degree}: ${d.on}`)),
      wide: true,
    },
    {
      id: 'awards',
      label: t('adminPeople.restricted.awards'),
      value: list(data.awards.map((a) => (a.on ? `${a.name} (${a.on})` : a.name))),
      wide: true,
    },
    {
      id: 'advisory',
      label: t('adminPeople.restricted.advisoryCouncil'),
      value: list(data.advisoryCouncilHistory),
      wide: true,
    },
    {
      id: 'di',
      label: t('adminPeople.restricted.diHistory'),
      value: list(data.diHistory),
      wide: true,
    },
    {
      id: 'lcc',
      label: t('adminPeople.restricted.lccCourses'),
      value: list(data.lccCourses),
      wide: true,
    },
    {
      id: 'sessions',
      label: t('adminPeople.restricted.diSessions'),
      value: list(data.diSessions),
      wide: true,
    },
    {
      id: 'social',
      label: t('adminPeople.restricted.socialNetworks'),
      value: list(data.socialNetworks.map((s) => `${s.network}: ${s.handle}`)),
      wide: true,
    },
  ];
  for (const [header, value] of Object.entries(data.extraColumns)) {
    items.push({ id: `extra:${header}`, label: header, value: present(value), wide: true });
  }
  if (data.ledgerImport) {
    for (const [key, value] of Object.entries(data.ledgerImport)) {
      items.push({
        id: `ledger:${key}`,
        label: `${t('adminPeople.restricted.ledger')}: ${key}`,
        value: present(stringify(value)),
      });
    }
  }
  return items.filter((item) => item.value !== null);
}

/**
 * The restricted data of one person (`person.restricted.read` only). Nothing is requested until the
 * button is pressed: every read writes one audit entry, and the notice says so before the press.
 * A holder without the permission gets nothing at all, not even a hint that the section exists.
 */
export function RestrictedSection({ personId }: { personId: ID }) {
  const { t } = useTranslation();
  const allowed = useCan('person.restricted.read');
  const [requested, setRequested] = useState(false);
  const query = usePersonRestricted(personId, { enabled: allowed && requested });
  if (!allowed) return null;

  const items = query.data ? itemsOf(query.data, t) : [];
  return (
    <section aria-labelledby="restricted-heading" className="flex flex-col gap-3 border-t pt-4">
      <h3 id="restricted-heading" className="flex items-center gap-2 text-base font-semibold">
        <LockKeyholeIcon className="size-4" aria-hidden="true" />
        {t('adminPeople.restricted.title')}
      </h3>
      {!requested ? (
        <>
          <InfoNotice tone="warning">{t('adminPeople.restricted.notice')}</InfoNotice>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={() => setRequested(true)}
          >
            <EyeIcon aria-hidden="true" />
            {t('adminPeople.restricted.show')}
          </Button>
        </>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} variant="section" />
      ) : query.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          <InfoNotice tone="info" role="status">
            {t('adminPeople.restricted.recorded')}
          </InfoNotice>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('adminPeople.restricted.empty')}</p>
          ) : (
            <KeyValueList items={items} layout="stacked" />
          )}
        </>
      )}
    </section>
  );
}
