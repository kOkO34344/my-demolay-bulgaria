import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

export type CheckoutOutcome = 'success' | 'cancelled' | null;

/**
 * The return from the hosted card page (M2f.5 contract): `?person=<subject>&checkout=success|cancelled&session=<id>` on
 * `/dues` or `/dues/old`. The demo mock returns `?payment=return&session=<id>`, read as a success. The outcome is read once
 * and the checkout parameters are then removed from the address (the `person` parameter stays).
 */
export function useCheckoutReturn(): CheckoutOutcome {
  const [params, setParams] = useSearchParams();
  const [outcome] = useState<CheckoutOutcome>(() => {
    const checkout = params.get('checkout');
    if (checkout === 'success' || params.get('payment') === 'return') return 'success';
    if (checkout === 'cancelled') return 'cancelled';
    return null;
  });
  const hasParams = params.has('checkout') || params.has('payment') || params.has('session');

  useEffect(() => {
    if (!hasParams) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('checkout');
        next.delete('payment');
        next.delete('session');
        return next;
      },
      { replace: true },
    );
  }, [hasParams, setParams]);

  return outcome;
}
