import { Navigate } from 'react-router';

import { RequireAuth, useAuth } from '@/auth';
import { FullPageLoader } from '@/components/common/LoadingSkeletons';
import { useSessionEnded } from '@/data/hooks';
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
 * New accounts are sent to the onboarding questionnaire once (OnboardingGate).
 * The two-step gate (MfaGate) comes first: until the code is entered nothing else mounts.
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
          <OnboardingGate>
            <AppLayout />
          </OnboardingGate>
        </RestrictedParentGate>
      </MfaGate>
    </RequireAuth>
  );
}
