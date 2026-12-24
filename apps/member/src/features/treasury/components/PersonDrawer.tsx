import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DetailSkeleton, ErrorState, KeyValueList, SideDrawer } from '@/components/common';
import { Button } from '@/components/ui/button';
import { usePersonLedger } from '@/data/hooks';
import type { ID } from '@/domain';
import type { PersonLedger } from '@/domain/types/dues';
import { useFormatters, useLocalized } from '@/i18n/public';

import { ChargeList } from '@/features/dues/components/ChargeList';
import { LegacyLedger } from '@/features/dues/components/LegacyLedger';
import { PaymentHistory } from '@/features/dues/components/PaymentHistory';
import { useMoney } from '@/features/dues/lib/money';

import { AdjustDialog } from './AdjustDialog';
import { RecordPaymentDialog } from './RecordPaymentDialog';
import { VoidPaymentButton } from './VoidPaymentButton';

/** One person's ledger for a reader (`?person=<id>`): charges, payments, adjustments and old debts, each apart. */
export function PersonDrawer({ person, onClose }: { person: ID | null; onClose: () => void }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const ledger = usePersonLedger(person);
  const name = ledger.data ? text(ledger.data.subject.displayName) : t('treasury.drawer.loading');

  return (
    <SideDrawer
      open={!!person}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={name}
      description={
        ledger.data?.subject.demId
          ? t('treasury.drawer.demId', { demId: ledger.data.subject.demId })
          : undefined
      }
      size="xl"
    >
      {ledger.isPending ? (
        <DetailSkeleton />
      ) : ledger.error ? (
        <ErrorState error={ledger.error} onRetry={() => void ledger.refetch()} />
      ) : (
        <LedgerBody ledger={ledger.data} name={name} />
      )}
    </SideDrawer>
  );
}

function LedgerBody({ ledger, name }: { ledger: PersonLedger; name: string }) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const [recording, setRecording] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const legacy = ledger.balances.legacy;
  const current = ledger.balances.current;
  const flags = [
    ledger.accountState === 'none' ? t('dues.accountState.none') : null,
    ledger.birthDateMissing ? t('dues.memberState.birth_date_missing') : null,
    ledger.demIdMissing ? t('dues.memberState.no_dem_id') : null,
    ledger.owesDues ? null : t('treasury.drawer.notOwed'),
  ].filter((f): f is string => !!f);

  return (
    <div className="flex flex-col gap-6">
      {(ledger.canRecord || ledger.canAdjust) && (
        <div className="flex flex-wrap gap-2">
          {ledger.canRecord && (
            <Button type="button" onClick={() => setRecording(true)}>
              {t('treasury.record.open')}
            </Button>
          )}
          {ledger.canAdjust && (
            <Button type="button" variant="outline" onClick={() => setAdjusting(true)}>
              {t('treasury.adjust.open')}
            </Button>
          )}
        </div>
      )}
      <KeyValueList
        layout="grid"
        items={[
          {
            id: 'balance',
            label: t('treasury.drawer.balance'),
            value: money.eur(current.balanceCents),
          },
          {
            id: 'arrears',
            label: t('treasury.drawer.arrears'),
            value: money.eur(current.arrearsCents),
          },
          {
            id: 'plan',
            label: t('treasury.drawer.plan'),
            value: ledger.plan
              ? t(`dues.cadence.${ledger.plan.cadence}`)
              : t('dues.cadence.monthly'),
          },
          {
            id: 'legacy',
            label: t('treasury.members.oldDebts'),
            value: legacy ? money.eur(legacy.balanceCents) : t('treasury.members.none'),
          },
          ...(ledger.creditOverLimitCents > 0
            ? [
                {
                  id: 'over',
                  label: t('treasury.drawer.overLimit'),
                  value: money.eur(ledger.creditOverLimitCents),
                },
              ]
            : []),
          ...(flags.length > 0
            ? [
                {
                  id: 'flags',
                  label: t('treasury.drawer.flags'),
                  value: flags.join(' · '),
                  wide: true,
                },
              ]
            : []),
        ]}
      />
      <section className="flex flex-col gap-2">
        <h3 className="text-base font-semibold">{t('duesPage.charges.title')}</h3>
        <ChargeList charges={ledger.charges} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-base font-semibold">{t('duesPage.payments.title')}</h3>
        <PaymentHistory
          payments={ledger.payments}
          actions={
            ledger.canAdjust
              ? (p) => (p.state === 'valid' ? <VoidPaymentButton payment={p} /> : null)
              : undefined
          }
        />
      </section>
      {ledger.adjustments.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{t('treasury.drawer.adjustments')}</h3>
          <ul className="space-y-1 text-sm">
            {ledger.adjustments.map((a) => (
              <li key={a.id}>
                {t('treasury.drawer.adjustmentLine', {
                  kind: t(`dues.adjustKind.${a.kind}`),
                  ledger: t(`dues.ledger.${a.ledger}`),
                  amount: money.eur(a.deltaCents),
                  date: fmt.date(a.createdAt),
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {ledger.legacyEntries.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-base font-semibold">{t('dues.ledger.legacy')}</h3>
          <LegacyLedger entries={ledger.legacyEntries} />
        </section>
      )}
      {ledger.canRecord && (
        <RecordPaymentDialog
          open={recording}
          onOpenChange={setRecording}
          preset={{ id: ledger.subject.id, name, demId: ledger.subject.demId }}
          ledger={
            legacy && legacy.balanceCents > 0 && current.balanceCents <= 0 ? 'legacy' : 'current'
          }
        />
      )}
      {ledger.canAdjust && (
        <AdjustDialog
          open={adjusting}
          onOpenChange={setAdjusting}
          person={ledger.subject.id}
          name={name}
          hasLegacy={legacy !== null}
        />
      )}
    </div>
  );
}
