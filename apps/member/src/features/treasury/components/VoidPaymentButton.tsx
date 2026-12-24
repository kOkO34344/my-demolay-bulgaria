import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/common';
import { Button } from '@/components/ui/button';
import { errorMessageKey } from '@/data/errors';
import { useVoidPayment } from '@/data/hooks';
import { NOTE_MAX } from '@/domain/schemas/dues';
import type { DuesPayment } from '@/domain/types/dues';
import { useFormatters } from '@/i18n/public';

import { useMoney } from '@/features/dues/lib/money';

/** Voids a payment (national `payment.record` only): the row stays, its receipt is cancelled and keeps its number. */
export function VoidPaymentButton({ payment }: { payment: DuesPayment }) {
  const { t } = useTranslation();
  const money = useMoney();
  const fmt = useFormatters();
  const voidPayment = useVoidPayment();
  const what = t('treasury.void.what', {
    amount: money.eur(payment.amountCents),
    date: fmt.date(`${payment.receivedOn}T12:00:00Z`),
  });
  return (
    <ConfirmDialog
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t('treasury.void.buttonFor', { what })}
        >
          {t('treasury.void.button')}
        </Button>
      }
      title={t('treasury.void.title')}
      description={t('treasury.void.description', { what })}
      confirmLabel={t('treasury.void.confirm')}
      pendingLabel={t('treasury.void.pending')}
      variant="destructive"
      reason={{ label: t('treasury.void.reason'), required: true, maxLength: NOTE_MAX }}
      onConfirm={async ({ reason }) => {
        try {
          await voidPayment.mutateAsync({ paymentId: payment.id, reason });
          toast.success(t('treasury.void.done'));
        } catch (error) {
          const { key, params } = errorMessageKey(error);
          toast.error(t(key, params));
          throw error;
        }
      }}
    />
  );
}
