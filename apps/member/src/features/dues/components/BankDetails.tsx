import { CopyIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { FOUNDATION_PAYMENT_DETAILS } from '@/config/foundation';
import { ibanGroups } from '@/domain/rules/dues';

import { voiceOf } from '../lib/payer';

export interface BankDetailsProps {
  /** `DM-<DeM ID>-<YYYY-MM>` or `DM-<DeM ID>-OLD`; null when the person has no DeM ID yet. */
  reference: string | null;
  payerIs: 'self' | 'parent';
}

interface Row {
  id: 'holder' | 'iban' | 'bic' | 'bank' | 'reference';
  value: string;
  /** What goes to the clipboard (the IBAN without spaces). */
  copy: string;
}

/**
 * The bank transfer details: holder, IBAN in groups of four, BIC, bank and the payment reference, each selectable and
 * with a copy button. One polite live region confirms each copy. The details come from `config/foundation.ts` and i18n.
 */
export function BankDetails({ reference, payerIs }: BankDetailsProps) {
  const { t } = useTranslation();
  const [announcement, setAnnouncement] = useState('');
  const headingId = useId();
  const d = FOUNDATION_PAYMENT_DETAILS;
  const rows: Row[] = [
    { id: 'holder', value: d.holder, copy: d.holder },
    { id: 'iban', value: ibanGroups(d.iban), copy: d.iban },
    { id: 'bic', value: d.bic, copy: d.bic },
    { id: 'bank', value: t(d.bankKey), copy: t(d.bankKey) },
    ...(reference ? [{ id: 'reference' as const, value: reference, copy: reference }] : []),
  ];

  const copy = async (row: Row) => {
    const label = t(`duesPage.bank.${row.id}`);
    try {
      await navigator.clipboard.writeText(row.copy);
      setAnnouncement(t('duesPage.bank.copied', { label }));
    } catch {
      setAnnouncement(t('duesPage.bank.copyFailed', { label }));
    }
  };

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h3 id={headingId} className="text-base font-semibold">
        {t('duesPage.bank.title')}
      </h3>
      <dl className="divide-y rounded-md border">
        {rows.map((row) => (
          <div
            key={row.id}
            className="grid gap-1 p-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-center sm:gap-4"
          >
            <dt className="text-sm text-muted-foreground">{t(`duesPage.bank.${row.id}`)}</dt>
            <dd className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span
                className={
                  row.id === 'iban' || row.id === 'reference' || row.id === 'bic'
                    ? 'font-mono text-base break-all select-all'
                    : 'text-base break-words select-all'
                }
              >
                {row.value}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 shrink-0 self-start sm:self-center"
                onClick={() => void copy(row)}
              >
                <CopyIcon aria-hidden="true" />
                {t(`duesPage.bank.copyButton.${row.id}`)}
              </Button>
            </dd>
          </div>
        ))}
      </dl>
      {!reference && (
        <p className="text-sm text-muted-foreground">
          {t('duesPage.bank.noReference', voiceOf(payerIs))}
        </p>
      )}
      <p className="text-sm">{t('duesPage.bank.note', voiceOf(payerIs))}</p>
      <p role="status" aria-live="polite" className="text-sm font-medium">
        {announcement}
      </p>
    </section>
  );
}
