import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

export type CheckoutOutcome = 'success' | 'cancelled' | null;

/**
 * The return from the hosted card page (M2f.5 contract): `?person=<subject>&checkout=success|cancelled&session=<id>` on
 * `/dues` or `/dues/old`; the demo mock returns the same address. The outcome is read once and the checkout parameters are
 * then removed from the address (the `person` parameter stays).
 */
export function useCheckoutReturn(): CheckoutOutcome {
  const [params, setParams] = useSearchParams();
  const [outcome] = useState<CheckoutOutcome>(() => {
    const checkout = params.get('checkout');
    if (checkout === 'success') return 'success';
    if (checkout === 'cancelled') return 'cancelled';
    return null;
  });
  const hasParams = params.has('checkout') || params.has('session');

  useEffect(() => {
    if (!hasParams) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('checkout');
        next.delete('session');
        return next;
      },
      { replace: true },
    );
  }, [hasParams, setParams]);

  return outcome;
}
