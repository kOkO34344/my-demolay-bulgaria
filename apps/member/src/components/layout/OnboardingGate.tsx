import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';

import { useMyOnboarding, useMyPerson } from '@/data/hooks';
import { paths, ROUTE_PATTERNS } from '@/lib/routes';

/** Stored wizard steps that are still before the questionnaire. */
const UNFINISHED_STEPS = ['confirm', 'photo', 'enrichment', 'chapter'];

/**
 * Sends a signed-in person to the first sign-in wizard while a step of it is unfinished (a claimed
 * member with a person record), then to the onboarding questionnaire once, and back to the page they
 * asked for afterwards. "Later" (or completing it) stops the redirect. While a status loads the page
 * renders normally, so nothing is blocked if the request fails.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { data } = useMyOnboarding();
  const { data: person } = useMyPerson();
  const here = `${location.pathname}${location.search}`;
  const onWelcome = location.pathname === ROUTE_PATTERNS.welcome;
  const onQuestionnaire = location.pathname === ROUTE_PATTERNS.onboarding;
  // The wizard decides for itself where its member goes next. The accept-again page comes first
  // (RequireCurrentConsent sits outside this gate), so it is never sent on to the wizard.
  if (onWelcome || location.pathname === ROUTE_PATTERNS.acceptTerms) return children;
  if (
    person &&
    (person.claimState === 'claimed' || person.claimState === 'minor_waiting') &&
    UNFINISHED_STEPS.includes(person.step)
  ) {
    return <Navigate to={paths.welcome(here === '/' ? undefined : here)} replace />;
  }
  if (data?.state === 'not_started' && !onQuestionnaire) {
    return <Navigate to={paths.onboarding(here === '/' ? undefined : here)} replace />;
  }
  return children;
}
