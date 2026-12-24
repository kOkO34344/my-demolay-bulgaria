import { Navigate } from 'react-router';

import { RequireAuth, useAuth } from '@/auth';
import { FullPageLoader } from '@/components/common/LoadingSkeletons';
import { useSessionEnded } from '@/data/hooks';
import { RequireCurrentConsent } from '@/features/legal/components/RequireCurrentConsent';
import { TourProvider } from '@/features/tours/TourProvider';
import { paths } from '@/lib/routes';

import { AppLayout } from './AppLayout';
import { MfaGate } from './MfaGate';
import { OnboardingGate } from './OnboardingGate';
import { RestrictedParentGate } from './RestrictedParentGate';
import { useIsSigningOut } from './signOutState';

/**
 * Layout route for every signed-in page: core `RequireAuth` (signed-out visitors →
 * `/login?redirect=<page>`) around the app frame. After a deliberate sign-out it goes to a clean
 * `/login` instead, so the next person to sign in is not sent to the previous user's page.
 * A pending parent (restricted session) sees only the parent screen (RestrictedParentGate).
 * The two-step gate (MfaGate) comes first: until the code is entered nothing else mounts.
 * Then a person who has not accepted the current legal documents is sent to /accept-terms
 * (RequireCurrentConsent), then new accounts to the onboarding questionnaire once (OnboardingGate).
 * Inside the gates sits the role tour (TourProvider, M2g.10): tips for the person's roles, once.
 */
export function ProtectedLayout() {
  const { status } = useAuth();
  const signingOut = useIsSigningOut();
  const sessionEnded = useSessionEnded();
  // A session cut short (another tab, a locked account) says so on the login screen.
  if (sessionEnded && status === 'anonymous') {
    return <Navigate to={`${paths.login()}?reason=session_ended`} replace />;
  }
  if (signingOut && status === 'anonymous') return <Navigate to={paths.login()} replace />;
  return (
    <RequireAuth loadingFallback={<FullPageLoader />}>
      <MfaGate>
        <RestrictedParentGate>
          <RequireCurrentConsent>
            <OnboardingGate>
              <TourProvider>
                <AppLayout />
              </TourProvider>
            </OnboardingGate>
          </RequireCurrentConsent>
        </RestrictedParentGate>
      </MfaGate>
    </RequireAuth>
  );
}
