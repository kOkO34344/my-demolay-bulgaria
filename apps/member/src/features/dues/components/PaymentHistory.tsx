import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { DataTable, type DataTableColumn } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import type { DuesPayment } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { useMoney } from '../lib/money';

export interface PaymentHistoryProps {
  payments: DuesPayment[];
  caption?: string;
  /** Extra cell at the end of each row (the Treasurer's void button). */
  actions?: (payment: DuesPayment) => React.ReactNode;
}

/** Payments with date, method, amount and a link to the numbered receipt. */
export function PaymentHistory({ payments, caption, actions }: PaymentHistoryProps) {
  const { t } = useTranslation();
  const fmt = useFormatters();
  const money = useMoney();
  const columns: DataTableColumn<DuesPayment>[] = [
    {
      id: 'date',
      header: t('duesPage.payments.date'),
      cell: (p) => fmt.date(`${p.receivedOn}T12:00:00Z`),
      mobile: 'title',
    },
    {
      id: 'method',
      header: t('duesPage.payments.method'),
      cell: (p) => t(`dues.method.${p.method}`),
    },
    {
      id: 'amount',
      header: t('duesPage.payments.amount'),
      cell: (p) => (
        <span className={p.state === 'void' ? 'line-through' : undefined}>
          {money.eur(p.amountCents)}
        </span>
      ),
      align: 'end',
    },
    {
      id: 'state',
      header: t('duesPage.payments.state'),
      cell: (p) => (
        <Badge variant={p.state === 'void' ? 'destructive' : 'success'}>
          {t(`dues.paymentState.${p.state}`)}
        </Badge>
      ),
    },
    {
      id: 'receipt',
      header: t('duesPage.payments.receipt'),
      cell: (p) =>
        p.receiptNumber ? (
          <Link
            to={paths.duesReceipt(p.id)}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
            aria-label={t('duesPage.payments.receiptLink', { number: p.receiptNumber })}
          >
            {t('duesPage.payments.receiptShort')}
          </Link>
        ) : (
          t('duesPage.payments.noReceipt')
        ),
      interactive: true,
    },
    ...(actions
      ? [
          {
            id: 'actions',
            header: t('duesPage.payments.actions'),
            hideHeader: true,
            cell: (p: DuesPayment) => actions(p),
            interactive: true,
          } satisfies DataTableColumn<DuesPayment>,
        ]
      : []),
  ];
  return (
    <DataTable
      data={payments}
      columns={columns}
      getRowId={(p) => p.id}
      caption={caption ?? t('duesPage.payments.caption')}
      emptyState={
        <p className="p-4 text-sm text-muted-foreground">{t('duesPage.payments.empty')}</p>
      }
    />
  );
}
