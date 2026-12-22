import { LinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';

import { EmptyState } from '@/components/common/EmptyState';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { useDocumentTitleOverride } from '@/components/common/useDocumentTitleOverride';
import { ErrorState } from '@/components/common/ErrorState';
import { buttonVariants } from '@/components/ui/button';
import { NotFoundError, ValidationError } from '@/data/errors';
import { useInvitationPreview } from '@/data/hooks';
import { paths } from '@/lib/routes';

import { AuthLayout } from '../components/AuthLayout';
import { SignupFlow } from '../components/SignupFlow';

/**
 * Signup from an invitation link (/invite/:token). A link that is unknown, used, revoked or
 * expired gets one explanation, with a way to sign up normally instead.
 *
 * Token hygiene: the token is a credential in a URL. It is read from the route once into state,
 * the preview is requested with it, and then the address is replaced with the token-free signup
 * route, so the token is not left in the address bar or the history. A reload therefore needs the
 * link from the email again, which the page says. The token is never put in a query key (the hook
 * hashes it), a toast, a log or an error.
 *
 * The address is cleaned only once the link has been judged: on success, or on a typed refusal
 * (not found / validation: the link is dead). A network or unknown failure says nothing about the
 * link, so the token stays in the address and the page offers a retry.
 */
export default function InvitationSignupPage() {
  const { t } = useTranslation();
  const { token: routeToken = '' } = useParams();
  const [token] = useState(routeToken);
  const preview = useInvitationPreview(token);
  useDocumentTitleOverride(t('invitations.accept.title'));

  const refused =
    preview.isError &&
    (preview.error instanceof NotFoundError || preview.error instanceof ValidationError);
  const retryable = preview.isError && !refused;
  const settled = preview.isSuccess || refused;
  useEffect(() => {
    if (settled) window.history.replaceState(window.history.state, '', paths.signup());
  }, [settled]);

  if (preview.data) return <SignupFlow invitation={preview.data} invitationToken={token} />;

  return (
    <AuthLayout>
      <h1 className="mb-6 text-3xl" data-page-heading="" tabIndex={-1}>
        {t('invitations.accept.title')}
      </h1>
      {preview.isPending ? (
        <FormSkeleton />
      ) : retryable ? (
        <ErrorState error={preview.error} onRetry={() => void preview.refetch()} />
      ) : (
        <EmptyState
          icon={LinkIcon}
          title={t('invitations.accept.invalidTitle')}
          description={t('invitations.accept.invalidBody')}
          headingLevel={2}
          action={
            <div className="flex flex-col gap-2">
              <Link to={paths.signup()} className={buttonVariants({ size: 'lg' })}>
                {t('signup.promptLink')}
              </Link>
              <Link to={paths.login()} className={buttonVariants({ variant: 'outline' })}>
                {t('auth.forgot.goToSignIn')}
              </Link>
            </div>
          }
        />
      )}
    </AuthLayout>
  );
}
