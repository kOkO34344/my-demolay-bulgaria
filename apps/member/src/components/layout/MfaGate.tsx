import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { useAuth } from '@/auth';
import { FullPageLoader } from '@/components/common/LoadingSkeletons';
import { useDocumentTitleOverride } from '@/components/common/useDocumentTitleOverride';
import { Button } from '@/components/ui/button';
import { useMfaState } from '@/data/hooks';
import { MfaChallengePanel } from '@/features/auth/components/MfaChallengePanel';
import { MfaEnrolPanel } from '@/features/auth/components/MfaEnrolPanel';

import { useSignOut } from './hooks';

function MfaScreen({ titleKey, children }: { titleKey: string; children: ReactNode }) {
  const { t } = useTranslation();
  const { signOut, isSigningOut } = useSignOut();
  useDocumentTitleOverride(t('mfa.pageTitle'));
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-4 px-4 py-8">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl" data-page-heading="" tabIndex={-1}>
          {t(titleKey)}
        </h1>
        <Button
          type="button"
          variant="outline"
          disabled={isSigningOut}
          onClick={() => void signOut()}
        >
          {t('common.actions.signOut')}
        </Button>
      </header>
      <main id="main-content" className="flex flex-col gap-4">
        {children}
      </main>
    </div>
  );
}

/**
 * Two-step sign-in. After the password step:
 *  - a member who has an enrolled authenticator app and a session below aal2 sees only the code
 *    screen and sign out;
 *  - a member the database requires a second step of (a national role, system administrator,
 *    person.read, system.manage, integration.manage) and who has no app yet, while the owner has
 *    turned enforcement on, sees only the enrolment screen and sign out;
 *  - everyone else passes straight through, and so does a failed status request: the database
 *    holds the real rule (the grants of a session below aal2 are those of a plain member).
 * The demo backend answers "not required".
 */
export function MfaGate({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { data, isPending } = useMfaState(status === 'authenticated');
  if (status !== 'authenticated') return <>{children}</>;
  if (isPending) return <FullPageLoader />;
  if (!data) return <>{children}</>;
  if (data.enrolled && data.level !== 'aal2') {
    return (
      <MfaScreen titleKey="mfa.challenge.title">
        <MfaChallengePanel />
      </MfaScreen>
    );
  }
  if (data.required && data.enforced && !data.enrolled) {
    return (
      <MfaScreen titleKey="mfa.enrol.title">
        <MfaEnrolPanel />
      </MfaScreen>
    );
  }
  return <>{children}</>;
}
