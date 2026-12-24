import { BanIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FOUNDATION_RECEIPT_IDENTITY, foundationAddressLine } from '@/config/foundation';
import type { Receipt } from '@/domain/types/dues';
import { formatCents } from '@/features/dues/lib/money';
import { formatDate, formatMonthYear, localizeText, type Locale } from '@/i18n/public';

/** The receipt is always printed in both languages, Bulgarian first. */
const LANGUAGES: readonly Locale[] = ['bg', 'en'];

function period(receipt: Receipt, lang: Locale): string | null {
  if (!receipt.periodFrom) return null;
  const from = formatMonthYear(`${receipt.periodFrom}T12:00:00Z`, lang);
  if (!receipt.periodTo || receipt.periodTo.slice(0, 7) === receipt.periodFrom.slice(0, 7))
    return from;
  return `${from} – ${formatMonthYear(`${receipt.periodTo}T12:00:00Z`, lang)}`;
}

function ReceiptBlock({ receipt, lang }: { receipt: Receipt; lang: Locale }) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT(lang);
  const id = FOUNDATION_RECEIPT_IDENTITY;
  const periodText = period(receipt, lang);
  const purpose = receipt.purpose ?? 'credit';
  const rows: Array<{ key: string; label: string; value: string }> = [
    { key: 'number', label: t('receipts.fields.number'), value: receipt.number },
    {
      key: 'issued',
      label: t('receipts.fields.issued'),
      value: formatDate(receipt.issuedAt, lang, 'long'),
    },
    {
      key: 'issuer',
      label: t('receipts.fields.issuer'),
      value: `${id.legalName}, ${t('receipts.fields.registration')} ${id.registrationNumber}, ${foundationAddressLine()}`,
    },
    {
      key: 'payer',
      label: t('receipts.fields.payer'),
      value: receipt.payer.demId
        ? t('receipts.payerWithId', {
            name: localizeText(receipt.payer.displayName, lang),
            demId: receipt.payer.demId,
          })
        : localizeText(receipt.payer.displayName, lang),
    },
    {
      key: 'chapter',
      label: t('receipts.fields.chapter'),
      value: localizeText(receipt.chapterName, lang),
    },
    {
      key: 'amount',
      label: t('receipts.fields.amount'),
      value: formatCents(receipt.amountCents, lang),
    },
    {
      key: 'received',
      label: t('receipts.fields.received'),
      value: formatDate(`${receipt.receivedOn}T12:00:00Z`, lang, 'long'),
    },
    {
      key: 'method',
      label: t('receipts.fields.method'),
      value: t(`dues.method.${receipt.method}`),
    },
    {
      key: 'purpose',
      label: t('receipts.fields.purpose'),
      value: t(`receipts.purpose.${purpose}`),
    },
    {
      key: 'period',
      label: t('receipts.fields.period'),
      value: periodText ?? t('receipts.noPeriod'),
    },
    ...(receipt.reference
      ? [{ key: 'reference', label: t('receipts.fields.reference'), value: receipt.reference }]
      : []),
  ];

  return (
    <section lang={lang} aria-labelledby={`receipt-${lang}`} className="flex flex-col gap-3">
      <h2 id={`receipt-${lang}`} className="text-xl font-semibold">
        {t('receipts.heading')}
      </h2>
      {receipt.state === 'cancelled' && (
        <p
          className="flex items-center gap-2 rounded-md border-2 border-destructive p-3 font-semibold"
          data-testid={`receipt-cancelled-${lang}`}
        >
          <BanIcon aria-hidden="true" className="size-5 shrink-0" />
          {receipt.cancelledAt
            ? t('receipts.cancelledOn', { date: formatDate(receipt.cancelledAt, lang, 'long') })
            : t('receipts.cancelled')}
        </p>
      )}
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
        {rows.map((row) => (
          <div key={row.key} className="contents" data-field={row.key}>
            <dt className="text-sm text-muted-foreground">{row.label}</dt>
            <dd className="break-words">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">{t('receipts.notVat')}</p>
    </section>
  );
}

/** The numbered payment receipt of the Foundation, Bulgarian first and English below (M2f.8). */
export function ReceiptSheet({ receipt }: { receipt: Receipt }) {
  return (
    <article
      className="receipt-print mx-auto flex w-full max-w-3xl flex-col gap-8 rounded-lg border bg-card p-4 text-card-foreground sm:p-8"
      aria-label={receipt.number}
    >
      {LANGUAGES.map((lang, index) => (
        <div key={lang} className={index > 0 ? 'border-t pt-8' : undefined}>
          <ReceiptBlock receipt={receipt} lang={lang} />
        </div>
      ))}
    </article>
  );
}
