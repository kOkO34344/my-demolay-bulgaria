import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';

import { useSubject } from '@/auth';
import { useConsentStatus } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { isConsentExempt } from '../consentGate';

/**
 * The accept-again gate (M2i decision C3). It asks `consentStatus()` on every load of the signed-in
 * shell, so an open session is covered as well as the next sign-in, and sends a person with a stale
 * required document to `/accept-terms?next=<page>`. While the status loads, or when the request
 * fails, the page renders normally (as `OnboardingGate` does); the database refuses nothing (Q5).
 * Pending and suspended accounts hold nothing yet and are not gated. Administrators are not exempt.
 */
export function RequireCurrentConsent({ children }: { children: ReactNode }) {
  const subject = useSubject();
  const location = useLocation();
  const gated = subject?.accountStatus === 'active';
  const { data } = useConsentStatus({ enabled: gated });
  if (!gated || !data || data.stale.length === 0 || isConsentExempt(location.pathname)) {
    return children;
  }
  const here = `${location.pathname}${location.search}`;
  return <Navigate to={paths.acceptTerms(here === '/' ? undefined : here)} replace />;
}
