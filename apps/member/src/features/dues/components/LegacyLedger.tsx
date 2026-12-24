import { useTranslation } from 'react-i18next';

import { DataTable, type DataTableColumn } from '@/components/common';
import type { LegacyEntry } from '@/domain/types/dues';

import { summarizeLegacy, type LegacyYearRow } from '../lib/legacy';
import { useMoney } from '../lib/money';

/**
 * The old debts with the ledger's actual numbers: the opening debt and, per year, what was due and what was paid, in euro
 * with the ledger's own figure beside it (leva before 2026). Shared by `/dues/old` and the Treasurer's drawer.
 */
export function LegacyLedger({ entries }: { entries: readonly LegacyEntry[] }) {
  const { t } = useTranslation();
  const money = useMoney();
  const { opening, years } = summarizeLegacy(entries);

  const both = (cents: number, orig: LegacyYearRow['chargedOriginal']) =>
    orig && orig.currency !== 'EUR'
      ? t('duesPage.old.withOriginal', {
          amount: money.eur(cents),
          original: money.original(orig.minor, orig.currency),
        })
      : money.eur(cents);

  const columns: DataTableColumn<LegacyYearRow>[] = [
    { id: 'year', header: t('duesPage.old.year'), cell: (r) => String(r.year), mobile: 'title' },
    {
      id: 'charged',
      header: t('duesPage.old.charged'),
      cell: (r) => both(r.chargedCents, r.chargedOriginal),
      align: 'end',
    },
    {
      id: 'paid',
      header: t('duesPage.old.paid'),
      cell: (r) => both(r.paidCents, r.paidOriginal),
      align: 'end',
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className="px-4 text-sm sm:px-5">
        <span className="font-medium">{t('duesPage.old.opening')}: </span>
        {opening
          ? opening.originalCurrency !== 'EUR'
            ? t('duesPage.old.withOriginal', {
                amount: money.eur(opening.amountCents),
                original: money.original(opening.originalMinor, opening.originalCurrency),
              })
            : money.eur(opening.amountCents)
          : t('duesPage.old.noOpening')}
      </p>
      <DataTable
        data={years}
        columns={columns}
        getRowId={(r) => String(r.year)}
        caption={t('duesPage.old.yearsCaption')}
        emptyState={
          <p className="p-4 text-sm text-muted-foreground">{t('duesPage.old.noYears')}</p>
        }
      />
    </div>
  );
}
