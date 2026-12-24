import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { InfoNotice } from '@/components/common';
import type { DuesPayment } from '@/domain/types/dues';

/** How long the page keeps asking for the card payment after the return from the provider. */
export const CHECKOUT_POLL_MS = 60_000;
export const CHECKOUT_POLL_INTERVAL_MS = 3_000;

/**
 * Shown after the return from the hosted card page (`?payment=return&session=<id>`, the return address the mock and M2f.5 use): "We are confirming your payment" until a card
 * payment received today is in the history (the provider's webhook arrived), then "Payment received". The page polls for
 * at most a minute; the message lives in a status region.
 */
export function CheckoutReturn({
  payments,
  today,
  onPoll,
}: {
  payments: DuesPayment[];
  today: string;
  onPoll: () => void;
}) {
  const { t } = useTranslation();
  const received = payments.some(
    (p) => p.method === 'stripe' && p.state === 'valid' && p.receivedOn === today,
  );
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (received || expired) return;
    const interval = window.setInterval(onPoll, CHECKOUT_POLL_INTERVAL_MS);
    const stop = window.setTimeout(() => setExpired(true), CHECKOUT_POLL_MS);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(stop);
    };
  }, [received, expired, onPoll]);

  return (
    <InfoNotice role="status" tone={received ? 'success' : 'info'}>
      {received
        ? t('duesPage.checkout.received')
        : expired
          ? t('duesPage.checkout.stillWaiting')
          : t('duesPage.checkout.confirming')}
    </InfoNotice>
  );
}
