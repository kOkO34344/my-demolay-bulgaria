import { useTranslation } from 'react-i18next';

import { DataTable, type DataTableColumn } from '@/components/common';
import type { DuesCharge } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';

import { useMoney } from '../lib/money';
import { periodLabel } from '../lib/period';
import { ChargeStatusBadge } from './ChargeStatusBadge';

/** Charges: a table on wider screens, cards on phones (DataTable does both). */
export function ChargeList({ charges, caption }: { charges: DuesCharge[]; caption?: string }) {
  const { t } = useTranslation();
  const fmt = useFormatters();
  const money = useMoney();
  const columns: DataTableColumn<DuesCharge>[] = [
    {
      id: 'period',
      header: t('duesPage.charges.period'),
      cell: (c) => periodLabel(c, fmt.lang),
      mobile: 'title',
    },
    {
      id: 'due',
      header: t('duesPage.charges.dueDate'),
      cell: (c) => fmt.date(`${c.dueDate}T12:00:00Z`),
      sortValue: (c) => c.dueDate,
    },
    {
      id: 'amount',
      header: t('duesPage.charges.amount'),
      cell: (c) => money.eur(c.amountCents),
      align: 'end',
    },
    {
      id: 'outstanding',
      header: t('duesPage.charges.outstanding'),
      cell: (c) => money.eur(c.outstandingCents),
      align: 'end',
    },
    {
      id: 'status',
      header: t('duesPage.charges.status'),
      cell: (c) => <ChargeStatusBadge status={c.status} />,
    },
  ];
  return (
    <DataTable
      data={charges}
      columns={columns}
      getRowId={(c) => c.id}
      caption={caption ?? t('duesPage.charges.caption')}
      emptyState={
        <p className="p-4 text-sm text-muted-foreground">{t('duesPage.charges.empty')}</p>
      }
    />
  );
}
