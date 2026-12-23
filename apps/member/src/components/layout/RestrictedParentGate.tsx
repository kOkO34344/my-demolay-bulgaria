import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useLocation, useSearchParams } from 'react-router';

import { isRestrictedSession, useSubject } from '@/auth';
import { Button } from '@/components/ui/button';
import { ParentConsentStep } from '@/features/minors/components/ParentConsentStep';
import { paths, ROUTE_PATTERNS } from '@/lib/routes';

import { useSignOut } from './hooks';
import { useRouteDocumentTitle } from './useRouteDocumentTitle';

/** The one address a restricted session lives at. */
export const RESTRICTED_PARENT_PATH = `${ROUTE_PATTERNS.welcome}?step=parent-consent`;

function RestrictedParentScreen() {
  const { t } = useTranslation();
  const { signOut, isSigningOut } = useSignOut();
  useRouteDocumentTitle();
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-4 px-4 py-8">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl">{t('shell.restricted.title')}</h1>
        <Button
          type="button"
          variant="outline"
          disabled={isSigningOut}
          onClick={() => void signOut()}
        >
          {t('common.actions.signOut')}
        </Button>
      </header>
      <p className="text-muted-foreground">{t('shell.restricted.description')}</p>
      <main id="main-content" className="flex flex-col gap-4">
        <ParentConsentStep />
      </main>
    </div>
  );
}

/**
 * A parent whose account still waits for approval signs in to a restricted session so that they can
 * give the consent of a child under 14 (M2d.8). Their account holds no permission, so everything
 * else would be empty or refused; this gate also stops the app frame, its navigation and its data
 * queries from mounting. Every address redirects to `/welcome?step=parent-consent`, which shows
 * only the children, the consent box and sign out. Everyone else passes straight through.
 */
export function RestrictedParentGate({ children }: { children: ReactNode }) {
  const subject = useSubject();
  const location = useLocation();
  const [params] = useSearchParams();
  if (!isRestrictedSession(subject)) return <>{children}</>;
  const onScreen = location.pathname === paths.welcome() && params.get('step') === 'parent-consent';
  if (!onScreen) return <Navigate to={RESTRICTED_PARENT_PATH} replace />;
  return <RestrictedParentScreen />;
}
