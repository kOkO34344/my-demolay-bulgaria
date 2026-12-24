import { CircleAlertIcon, CircleCheckIcon, PiggyBankIcon, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { KeyValueList, SectionCard } from '@/components/common';
import type { MyDues } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';

import { useMoney } from '../lib/money';
import { voiceOf } from '../lib/payer';

type Standing = 'owed' | 'paidUp' | 'credit';

const ICON: Record<Standing, LucideIcon> = {
  owed: CircleAlertIcon,
  paidUp: CircleCheckIcon,
  credit: PiggyBankIcon,
};

/** The current balance, the overdue part, the next due date and any credit. Words and icons, not colour alone. */
export function BalanceCard({ dues }: { dues: MyDues }) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const current = dues.balances.current;
  const standing: Standing =
    current.balanceCents > 0 ? 'owed' : current.balanceCents < 0 ? 'credit' : 'paidUp';
  const Icon = ICON[standing];
  const voice = voiceOf(dues.payerIs);

  return (
    <SectionCard title={t('duesPage.balance.title')}>
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-lg font-semibold">
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          <span>{t(`duesPage.balance.standing.${standing}`, voice)}</span>
        </p>
        <KeyValueList
          layout="grid"
          items={[
            {
              id: 'balance',
              label: t('duesPage.balance.balance'),
              value: (
                <span className="text-xl font-semibold">
                  {money.eur(Math.max(current.balanceCents, 0))}
                </span>
              ),
            },
            {
              id: 'arrears',
              label: t('duesPage.balance.arrears'),
              value:
                current.arrearsCents > 0
                  ? t('duesPage.balance.arrearsValue', {
                      amount: money.eur(current.arrearsCents),
                      count: current.overdueCharges,
                    })
                  : t('duesPage.balance.noArrears'),
            },
            {
              id: 'next',
              label: t('duesPage.balance.nextDue'),
              value: dues.nextCharge
                ? t('duesPage.balance.nextDueValue', {
                    date: fmt.date(`${dues.nextCharge.dueDate}T12:00:00Z`, 'long'),
                    amount: money.eur(dues.nextCharge.outstandingCents),
                  })
                : t('duesPage.balance.nothingDue'),
            },
          ]}
        />
        {current.balanceCents < 0 && (
          <p className="text-sm">
            {t('duesPage.balance.credit', { amount: money.eur(-current.balanceCents) })}
          </p>
        )}
        {dues.creditOverLimitCents > 0 && (
          <p className="text-sm">
            {t('duesPage.balance.overLimit', {
              ...voice,
              amount: money.eur(dues.creditOverLimitCents),
            })}
          </p>
        )}
      </div>
    </SectionCard>
  );
}
