import { useTranslation } from 'react-i18next';

import {
  DetailSkeleton,
  EmptyState,
  ErrorState,
  InfoNotice,
  KeyValueList,
  PageHeader,
  PageStack,
  SectionCard,
} from '@/components/common';
import { useMyDues } from '@/data/hooks';
import { toSofiaDateKey, useFormatters } from '@/i18n/public';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';

import { CheckoutReturn } from '../components/CheckoutReturn';
import { HowToPay } from '../components/HowToPay';
import { LegacyLedger } from '../components/LegacyLedger';
import { PaymentHistory } from '../components/PaymentHistory';
import { useCheckoutReturn } from '../lib/checkoutReturn';
import { useMoney } from '../lib/money';
import { usePayerTarget, voiceOf } from '../lib/payer';

/**
 * `/dues/old` (M2f.3): the old debts of 2022 to 2026 from the ledger, with its actual numbers, kept apart from the dues
 * that start in 2027 and paid with the reference `DM-<DeM ID>-OLD`.
 */
export default function OldDebtsPage() {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const { person } = usePayerTarget();
  const dues = useMyDues(person);
  const checkout = useCheckoutReturn();
  const today = toSofiaDateKey(clock.now());
  const back = {
    to: paths.dues(person && dues.data?.payerIs === 'parent' ? { person } : undefined),
    label: t('duesPage.old.back'),
  };
  const header = (
    <PageHeader
      title={t('duesPage.old.title')}
      description={t('duesPage.old.description')}
      backLink={back}
    />
  );

  if (dues.isPending)
    return (
      <>
        {header}
        <DetailSkeleton />
      </>
    );
  if (dues.error)
    return (
      <>
        {header}
        <ErrorState error={dues.error} onRetry={() => void dues.refetch()} />
      </>
    );

  const data = dues.data;
  const legacy = data.balances.legacy;
  if (!legacy)
    return (
      <>
        {header}
        <EmptyState title={t('duesPage.old.none', voiceOf(data.payerIs))} />
      </>
    );

  const payments = data.payments.filter((p) => p.ledger === 'legacy');
  const adjustments = data.adjustments.filter((a) => a.ledger === 'legacy');

  return (
    <>
      {header}
      <PageStack>
        {checkout && (
          <CheckoutReturn
            outcome={checkout}
            payments={data.payments}
            today={today}
            onPoll={() => void dues.refetch()}
          />
        )}
        <InfoNotice tone="neutral">{t('duesPage.old.apart')}</InfoNotice>
        <SectionCard title={t('duesPage.old.balanceTitle')}>
          <KeyValueList
            layout="grid"
            items={[
              {
                id: 'balance',
                label: t('duesPage.old.balance'),
                value: (
                  <span className="text-xl font-semibold">{money.eur(legacy.balanceCents)}</span>
                ),
              },
              {
                id: 'charged',
                label: t('duesPage.old.chargedTotal'),
                value: money.eur(legacy.chargedCents),
              },
              {
                id: 'paid',
                label: t('duesPage.old.paidTotal'),
                value: money.eur(legacy.paidCents),
              },
              ...(legacy.adjustedCents !== 0
                ? [
                    {
                      id: 'adjusted',
                      label: t('duesPage.old.adjusted'),
                      value: money.eur(legacy.adjustedCents),
                    },
                  ]
                : []),
            ]}
          />
        </SectionCard>
        <SectionCard title={t('duesPage.old.ledgerTitle')} flush>
          <LegacyLedger entries={data.legacyEntries} />
        </SectionCard>
        <SectionCard title={t('duesPage.old.since')} flush>
          <PaymentHistory payments={payments} />
          {adjustments.length > 0 && (
            <ul className="space-y-1 px-4 py-3 text-sm sm:px-5">
              {adjustments.map((a) => (
                <li key={a.id}>
                  {t('duesPage.old.adjustmentLine', {
                    kind: t(`dues.adjustKind.${a.kind}`),
                    amount: money.eur(a.deltaCents),
                    date: fmt.date(a.createdAt),
                  })}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
        {legacy.balanceCents > 0 && (
          <HowToPay dues={data} person={person} ledger="legacy" reference={data.oldReference} />
        )}
      </PageStack>
    </>
  );
}
