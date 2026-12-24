import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { DataTable, type DataTableColumn } from '@/components/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePaymentsJournal } from '@/data/hooks';
import { DB_LIMITS } from '@/domain/limits';
import type { Ledger, PaymentJournalRow, PaymentMethod, PaymentState } from '@/domain/types/dues';
import { useFormatters, useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { useMoney } from '@/features/dues/lib/money';

import { SELECT_CLASS } from '../lib/fieldProps';
import { serializeTreasuryQuery, type TreasuryUrlState } from '../lib/treasuryQuery';
import { ChapterFilter } from './ChapterFilter';
import { ExportButton } from './ExportButton';
import { Field } from './Field';
import { RecordPaymentDialog } from './RecordPaymentDialog';

const PAGE_SIZE = DB_LIMITS.DUES_PAGE_MAX;
const METHODS: PaymentMethod[] = ['bank_transfer', 'cash', 'stripe'];
const STATES: PaymentState[] = ['valid', 'void'];
const LEDGERS: Ledger[] = ['current', 'legacy'];

/**
 * The payments journal (owner decision 2026-12-24): every payment of the reader's scope, newest first, filtered by date
 * received, method, state, ledger and (national readers) chapter. Each row links to the person's ledger (the drawer of
 * this page) and to the numbered receipt. The valid totals of the filter are shown per ledger, never added together.
 * Recording a payment and the CSV export sit above the table.
 */
export function PaymentsTab({
  state,
  readsAll,
  recordsAny,
  onChange,
}: {
  state: TreasuryUrlState;
  readsAll: boolean;
  recordsAny: boolean;
  onChange: (patch: Partial<TreasuryUrlState>) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const money = useMoney();
  const fmt = useFormatters();
  const base = useId();
  const [recording, setRecording] = useState(false);
  const journal = usePaymentsJournal({
    ...(state.chapter ? { chapterId: state.chapter } : {}),
    ...(state.from ? { from: state.from } : {}),
    ...(state.to ? { to: state.to } : {}),
    ...(state.method ? { method: state.method } : {}),
    ...(state.payment ? { state: state.payment } : {}),
    ...(state.ledger ? { ledger: state.ledger } : {}),
    limit: PAGE_SIZE,
    offset: (state.page - 1) * PAGE_SIZE,
  });

  const columns: DataTableColumn<PaymentJournalRow>[] = [
    {
      id: 'date',
      header: t('duesPage.payments.date'),
      cell: (r) => fmt.date(`${r.receivedOn}T12:00:00Z`),
    },
    {
      id: 'person',
      header: t('treasury.members.name'),
      cell: (r) => (
        <Link
          to={`?${serializeTreasuryQuery({ ...state, person: r.personId }).toString()}`}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
          aria-label={t('treasury.payments.openLedger', { name: text(r.displayName) })}
        >
          {text(r.displayName)}
        </Link>
      ),
      mobile: 'title',
      interactive: true,
    },
    {
      id: 'demId',
      header: t('treasury.members.demId'),
      cell: (r) => r.demId ?? t('treasury.members.noDemId'),
    },
    ...(readsAll
      ? ([
          {
            id: 'chapter',
            header: t('treasury.overview.chapter'),
            cell: (r) => text(r.chapterName),
          },
        ] satisfies DataTableColumn<PaymentJournalRow>[])
      : []),
    {
      id: 'ledger',
      header: t('treasury.payments.ledger'),
      cell: (r) => t(`dues.ledger.${r.ledger}`),
    },
    {
      id: 'method',
      header: t('duesPage.payments.method'),
      cell: (r) => t(`dues.method.${r.method}`),
    },
    {
      id: 'amount',
      header: t('duesPage.payments.amount'),
      cell: (r) => (
        <span className={r.state === 'void' ? 'line-through' : undefined}>
          {money.eur(r.amountCents)}
        </span>
      ),
      align: 'end',
    },
    {
      id: 'state',
      header: t('duesPage.payments.state'),
      cell: (r) => (
        <Badge variant={r.state === 'void' ? 'destructive' : 'success'}>
          {t(`dues.paymentState.${r.state}`)}
        </Badge>
      ),
    },
    {
      id: 'receipt',
      header: t('duesPage.payments.receipt'),
      cell: (r) =>
        r.receiptNumber ? (
          <Link
            to={paths.duesReceipt(r.id)}
            className="inline-flex min-h-11 items-center underline underline-offset-4"
            aria-label={t('duesPage.payments.receiptLink', { number: r.receiptNumber })}
          >
            {r.receiptNumber}
          </Link>
        ) : (
          t('duesPage.payments.noReceipt')
        ),
      interactive: true,
    },
  ];

  const select = <T extends string>(
    key: 'method' | 'payment' | 'ledger',
    label: string,
    all: string,
    values: T[],
    labelOf: (value: T) => string,
  ) => (
    <div className="sm:w-48">
      <Field id={`${base}-${key}`} label={label}>
        <select
          id={`${base}-${key}`}
          className={SELECT_CLASS}
          value={state[key] ?? ''}
          onChange={(e) => onChange({ [key]: e.target.value || null, page: 1 })}
        >
          <option value="">{all}</option>
          {values.map((value) => (
            <option key={value} value={value}>
              {labelOf(value)}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {recordsAny && (
          <Button type="button" onClick={() => setRecording(true)}>
            {t('treasury.record.open')}
          </Button>
        )}
        <ExportButton
          kind="payments"
          filter={{
            ...(state.chapter ? { chapterId: state.chapter } : {}),
            ...(state.from ? { from: state.from } : {}),
            ...(state.to ? { to: state.to } : {}),
          }}
        />
      </div>
      <p className="text-sm text-muted-foreground">
        {recordsAny ? t('treasury.payments.howRecord') : t('treasury.payments.readOnly')}
      </p>
      {journal.data && (
        <p role="status" className="text-sm">
          {t('treasury.payments.totals', {
            count: journal.data.total,
            current: money.eur(journal.data.validCents.current),
            legacy: money.eur(journal.data.validCents.legacy),
          })}
        </p>
      )}
      <DataTable
        data={journal.data?.items}
        columns={columns}
        getRowId={(r) => r.id}
        getRowLabel={(r) => text(r.displayName)}
        caption={t('treasury.payments.caption')}
        isLoading={journal.isPending}
        error={journal.error}
        onRetry={() => void journal.refetch()}
        emptyState={
          <p className="p-4 text-sm text-muted-foreground">{t('treasury.payments.empty')}</p>
        }
        pagination={
          journal.data && journal.data.total > PAGE_SIZE
            ? {
                page: state.page,
                pageSize: PAGE_SIZE,
                total: journal.data.total,
                onPageChange: (page) => onChange({ page }),
              }
            : undefined
        }
        toolbar={
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="sm:w-44">
              <Field id={`${base}-from`} label={t('treasury.overview.from')}>
                <Input
                  id={`${base}-from`}
                  type="date"
                  value={state.from ?? ''}
                  onChange={(e) => onChange({ from: e.target.value || null, page: 1 })}
                />
              </Field>
            </div>
            <div className="sm:w-44">
              <Field id={`${base}-to`} label={t('treasury.overview.to')}>
                <Input
                  id={`${base}-to`}
                  type="date"
                  value={state.to ?? ''}
                  onChange={(e) => onChange({ to: e.target.value || null, page: 1 })}
                />
              </Field>
            </div>
            {select(
              'method',
              t('duesPage.payments.method'),
              t('treasury.payments.allMethods'),
              METHODS,
              (m) => t(`dues.method.${m}`),
            )}
            {select(
              'payment',
              t('duesPage.payments.state'),
              t('treasury.payments.allStates'),
              STATES,
              (s) => t(`dues.paymentState.${s}`),
            )}
            {select(
              'ledger',
              t('treasury.payments.ledger'),
              t('treasury.payments.allLedgers'),
              LEDGERS,
              (l) => t(`dues.ledger.${l}`),
            )}
            {readsAll && (
              <div className="sm:w-64">
                <ChapterFilter
                  value={state.chapter}
                  onChange={(chapter) => onChange({ chapter, page: 1 })}
                />
              </div>
            )}
          </div>
        }
      />
      {recordsAny && <RecordPaymentDialog open={recording} onOpenChange={setRecording} />}
    </div>
  );
}
