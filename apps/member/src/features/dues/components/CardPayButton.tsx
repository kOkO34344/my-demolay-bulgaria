import { CreditCardIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cardPaymentsAvailable, cardPaymentsBuildSwitch } from '@/config/foundation';
import { errorMessageKey } from '@/data/errors';
import { useStartCheckout } from '@/data/hooks';
import type { ID } from '@/domain';
import type { Ledger, MyDues } from '@/domain/types/dues';

import { checkoutNavigation } from '../lib/checkout';
import { useMoney } from '../lib/money';

const AHEAD_CHOICES = [0, 1, 3, 6, 12] as const;

export interface CardPayButtonProps {
  dues: MyDues;
  person: ID | undefined;
  ledger: Ledger;
}

/**
 * Card payment through the provider's hosted page. The amount is computed on the server from the ledger (and the months
 * paid ahead); the button never sends one. Disabled, with the reason in words, while the provider is not available or
 * there is nothing to pay.
 */
export function CardPayButton({ dues, person, ledger }: CardPayButtonProps) {
  const { t } = useTranslation();
  const money = useMoney();
  const checkout = useStartCheckout();
  const [ahead, setAhead] = useState(0);
  const reasonId = useId();
  const aheadId = useId();

  const balance =
    ledger === 'current'
      ? dues.balances.current.balanceCents
      : (dues.balances.legacy?.balanceCents ?? 0);
  const outstanding = Math.max(balance, 0);
  const available = cardPaymentsAvailable(cardPaymentsBuildSwitch(), dues.paymentProvider);
  const aheadChoices = AHEAD_CHOICES.filter((n) => n <= dues.aheadMaxMonths);
  const canAhead = ledger === 'current' && dues.owesDues && aheadChoices.length > 1;
  const nothing = outstanding === 0 && ahead === 0;
  const disabledReason = !available
    ? t('duesPage.card.unavailable')
    : nothing
      ? t('duesPage.card.nothingToPay')
      : null;

  const pay = async () => {
    try {
      const { url } = await checkout.mutateAsync({ person, ledger, aheadMonths: ahead });
      checkoutNavigation.go(url);
    } catch (error) {
      const { key, params } = errorMessageKey(error);
      toast.error(t(key, params));
    }
  };

  const label =
    ahead > 0
      ? outstanding > 0
        ? t('duesPage.card.payWithAhead', { amount: money.eur(outstanding), count: ahead })
        : t('duesPage.card.payAhead', { count: ahead })
      : t('duesPage.card.pay', { amount: money.eur(outstanding) });

  return (
    <div className="flex flex-col gap-3">
      {canAhead && (
        <div className="flex flex-col gap-1">
          <Label htmlFor={aheadId}>{t('duesPage.card.aheadLabel')}</Label>
          <select
            id={aheadId}
            className="h-11 w-full max-w-xs rounded-md border border-input bg-card px-3 text-base focus-ring"
            value={ahead}
            onChange={(event) => setAhead(Number(event.target.value))}
          >
            {aheadChoices.map((n) => (
              <option key={n} value={n}>
                {n === 0
                  ? t('duesPage.card.aheadNone')
                  : t('duesPage.card.aheadMonths', { count: n })}
              </option>
            ))}
          </select>
        </div>
      )}
      <div>
        <Button
          type="button"
          size="lg"
          disabled={!!disabledReason || checkout.isPending}
          aria-describedby={disabledReason ? reasonId : undefined}
          onClick={() => void pay()}
        >
          <CreditCardIcon aria-hidden="true" />
          {checkout.isPending ? t('duesPage.card.starting') : label}
        </Button>
      </div>
      {disabledReason && (
        <p id={reasonId} className="text-sm text-muted-foreground">
          {disabledReason}
        </p>
      )}
      {!disabledReason && ahead > 0 && (
        <p className="text-sm text-muted-foreground">{t('duesPage.card.aheadNote')}</p>
      )}
    </div>
  );
}
