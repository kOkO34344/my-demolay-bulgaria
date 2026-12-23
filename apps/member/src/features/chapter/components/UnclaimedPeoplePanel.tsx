import { PhoneIcon, UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { DataTable, EmptyState, type DataTableColumn } from '@/components/common';
import { InfoNotice } from '@/components/common/InfoNotice';
import { Section } from '@/components/common/Section';
import { useChapterPeople } from '@/data/hooks';
import type { ID } from '@/domain';
import type { ChapterPerson } from '@/domain/types/people';
import { labelKeys } from '@/i18n/labels';
import { useLocalized } from '@/i18n/public';

import { ClaimStateBadge } from '@/features/admin/people/components/ClaimStateBadge';

const PAGE = { page: 1, pageSize: 200 } as const;

/**
 * "Not signed up yet" (`/chapter?tab=signup`, `person.chapter.read` holders): the chapter's people
 * who have not created an account, with their claim state and phone so a leader can ring them. The
 * repository sends a phone only for people who have not signed up, and never a birth date, address,
 * email or answer. The phone is the only contact shown.
 */
export function UnclaimedPeoplePanel({ chapterId }: { chapterId: ID }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const query = useChapterPeople(chapterId, PAGE);
  const rows = (query.data?.items ?? []).filter((person) => person.claimState !== 'claimed');

  const columns: DataTableColumn<ChapterPerson>[] = [
    {
      id: 'name',
      header: t('adminPeople.chapterSignup.columns.name'),
      mobile: 'title',
      cell: (row) => <span className="font-medium">{text(row.displayName)}</span>,
    },
    {
      id: 'type',
      header: t('adminPeople.chapterSignup.columns.type'),
      cell: (row) => t(labelKeys.memberType(row.memberType)),
    },
    {
      id: 'claim',
      header: t('adminPeople.chapterSignup.columns.claim'),
      cell: (row) => <ClaimStateBadge state={row.claimState} />,
    },
    {
      id: 'phone',
      header: t('adminPeople.chapterSignup.columns.phone'),
      interactive: true,
      cell: (row) =>
        row.phone ? (
          <a
            href={`tel:${row.phone.replace(/[^+\d]/g, '')}`}
            className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary underline underline-offset-4"
          >
            <PhoneIcon className="size-4" aria-hidden="true" />
            {row.phone}
          </a>
        ) : (
          <span className="text-muted-foreground">{t('adminPeople.chapterSignup.noPhone')}</span>
        ),
    },
  ];

  return (
    <Section
      title={t('adminPeople.chapterSignup.title')}
      description={t('adminPeople.chapterSignup.description')}
    >
      <div className="flex flex-col gap-4">
        <InfoNotice tone="info">{t('adminPeople.chapterSignup.callToAction')}</InfoNotice>
        <p role="status" className="text-sm text-muted-foreground">
          {query.data ? t('adminPeople.chapterSignup.count', { count: rows.length }) : ''}
        </p>
        <DataTable
          caption={t('adminPeople.chapterSignup.caption')}
          data={query.data ? rows : undefined}
          columns={columns}
          getRowId={(row) => row.id}
          isLoading={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
          pageSize={25}
          emptyState={
            <EmptyState
              icon={UsersIcon}
              title={t('adminPeople.chapterSignup.emptyTitle')}
              description={t('adminPeople.chapterSignup.emptyDescription')}
            />
          }
        />
      </div>
    </Section>
  );
}
