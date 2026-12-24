import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DataTable,
  ErrorState,
  KeyValueList,
  SectionCard,
  TableSkeleton,
  type DataTableColumn,
} from '@/components/common';
import { Input } from '@/components/ui/input';
import { useDuesOverview } from '@/data/hooks';
import type { DuesChapterRow, DuesOverviewQuery } from '@/domain/types/dues';
import { useFormatters, useLocalized } from '@/i18n/public';

import { useMoney } from '@/features/dues/lib/money';

import type { TreasuryUrlState } from '../lib/treasuryQuery';
import { ChapterFilter } from './ChapterFilter';
import { Field } from './Field';

/**
 * Collected, to collect and arrears for the chosen dates (default: this year to date), the counts, the table by chapter
 * for national readers, and the old debts in a card of their own that is never added into the figures.
 */
export function OverviewTab({
  state,
  readsAll,
  onChange,
}: {
  state: TreasuryUrlState;
  readsAll: boolean;
  onChange: (patch: Partial<TreasuryUrlState>) => void;
}) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const { text } = useLocalized();
  const base = useId();
  const query: DuesOverviewQuery = {
    ...(state.chapter ? { chapterId: state.chapter } : {}),
    ...(state.from ? { from: state.from } : {}),
    ...(state.to ? { to: state.to } : {}),
  };
  const overview = useDuesOverview(query);

  const columns: DataTableColumn<DuesChapterRow>[] = [
    {
      id: 'chapter',
      header: t('treasury.overview.chapter'),
      cell: (r) => text(r.name),
      mobile: 'title',
    },
    {
      id: 'collected',
      header: t('treasury.overview.collected'),
      cell: (r) => money.eur(r.collectedCents),
      align: 'end',
    },
    {
      id: 'toCollect',
      header: t('treasury.overview.toCollect'),
      cell: (r) => money.eur(r.toCollectCents),
      align: 'end',
    },
    {
      id: 'arrears',
      header: t('treasury.overview.arrears'),
      cell: (r) => money.eur(r.arrearsCents),
      align: 'end',
    },
    {
      id: 'paidUp',
      header: t('dues.memberState.paid_up'),
      cell: (r) => fmt.number(r.paidUp),
      align: 'end',
    },
    {
      id: 'inArrears',
      header: t('dues.memberState.arrears'),
      cell: (r) => fmt.number(r.inArrears),
      align: 'end',
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id={`${base}-from`} label={t('treasury.overview.from')}>
          <Input
            id={`${base}-from`}
            type="date"
            value={state.from ?? overview.data?.from ?? ''}
            onChange={(e) => onChange({ from: e.target.value || null })}
          />
        </Field>
        <Field id={`${base}-to`} label={t('treasury.overview.to')}>
          <Input
            id={`${base}-to`}
            type="date"
            value={state.to ?? overview.data?.to ?? ''}
            onChange={(e) => onChange({ to: e.target.value || null })}
          />
        </Field>
        {readsAll && (
          <ChapterFilter value={state.chapter} onChange={(chapter) => onChange({ chapter })} />
        )}
      </div>
      {overview.isPending ? (
        <TableSkeleton />
      ) : overview.error ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <SectionCard
            title={t('treasury.overview.figures')}
            description={t('treasury.overview.range', {
              from: fmt.date(`${overview.data.from}T12:00:00Z`),
              to: fmt.date(`${overview.data.to}T12:00:00Z`),
            })}
          >
            <KeyValueList
              layout="grid"
              items={[
                {
                  id: 'collected',
                  label: t('treasury.overview.collected'),
                  value: money.eur(overview.data.collectedCents),
                },
                {
                  id: 'toCollect',
                  label: t('treasury.overview.toCollect'),
                  value: money.eur(overview.data.toCollectCents),
                },
                {
                  id: 'arrears',
                  label: t('treasury.overview.arrears'),
                  value: money.eur(overview.data.arrearsCents),
                },
                {
                  id: 'charged',
                  label: t('treasury.overview.charged'),
                  value: money.eur(overview.data.chargedCents),
                },
              ]}
            />
          </SectionCard>
          <SectionCard title={t('treasury.overview.counts')}>
            <KeyValueList
              layout="grid"
              items={(
                [
                  ['paidUp', 'paid_up'],
                  ['inArrears', 'arrears'],
                  ['noAccount', 'no_account'],
                  ['birthDateMissing', 'birth_date_missing'],
                  ['noDemId', 'no_dem_id'],
                ] as const
              ).map(([key, label]) => ({
                id: key,
                label: t(`dues.memberState.${label}`),
                value: fmt.number(overview.data.counts[key]),
              }))}
            />
          </SectionCard>
          {readsAll && (
            <SectionCard title={t('treasury.overview.byChapter')} flush>
              <DataTable
                data={overview.data.byChapter}
                columns={columns}
                getRowId={(r) => r.chapterId}
                caption={t('treasury.overview.byChapterCaption')}
              />
            </SectionCard>
          )}
          <SectionCard
            title={t('treasury.overview.legacyTitle')}
            description={t('treasury.overview.legacyApart')}
          >
            <KeyValueList
              layout="grid"
              items={[
                {
                  id: 'people',
                  label: t('treasury.overview.legacyPeople'),
                  value: fmt.number(overview.data.legacy.people),
                },
                {
                  id: 'charged',
                  label: t('duesPage.old.chargedTotal'),
                  value: money.eur(overview.data.legacy.chargedCents),
                },
                {
                  id: 'paid',
                  label: t('duesPage.old.paidTotal'),
                  value: money.eur(overview.data.legacy.paidCents),
                },
                {
                  id: 'balance',
                  label: t('duesPage.old.balance'),
                  value: money.eur(overview.data.legacy.balanceCents),
                },
              ]}
            />
          </SectionCard>
        </>
      )}
    </div>
  );
}
