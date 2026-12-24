import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';

import { ErrorState } from '@/components/common/ErrorState';
import { InfoNotice } from '@/components/common/InfoNotice';
import { FormSkeleton } from '@/components/common/LoadingSkeletons';
import { useSignOut } from '@/components/layout/hooks';
import { Button } from '@/components/ui/button';
import { useAcceptCurrentConsent, useConsentStatus } from '@/data/hooks';
import type { AcceptCurrentInput } from '@/domain';
import { useDocumentTitle } from '@/i18n/public';

import { AcceptForm } from '../components/AcceptForm';
import { ConsentDocuments } from '../components/ConsentDocuments';
import type { LegalCatalogue } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';
import { useLegalCatalogue } from '../useLegalCatalogue';
import { acceptNextTarget } from '../acceptNext';

export interface AcceptTermsPageProps {
  /** Tests pass fixtures; the route uses the real files. */
  catalogue?: LegalCatalogue;
  paths?: LegalPaths;
}

/**
 * `/accept-terms`: "We updated these documents". A required checkbox for every stale kind with its
 * documents (version, date, link), a separate optional photo choice when that version changed, and
 * Sign out, which is always there. A person under 14 sees who has to accept for them and only
 * Sign out. Focus moves to the heading on load and to the error when a save fails.
 */
export default function AcceptTermsPage({
  catalogue: override,
  paths: legalPaths = DEFAULT_LEGAL_PATHS,
}: AcceptTermsPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = acceptNextTarget(params.get('next'));
  const status = useConsentStatus();
  const accept = useAcceptCurrentConsent();
  const { catalogue } = useLegalCatalogue(override);
  const { signOut, isSigningOut } = useSignOut();
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = status.data !== undefined;
  useDocumentTitle(t('legal.gate.title'));

  useEffect(() => {
    if (ready) heading.current?.focus();
  }, [ready]);

  const onAccept = async (input: AcceptCurrentInput) => {
    await accept.mutateAsync(input);
    void navigate(next, { replace: true });
  };

  const signOutButton = (
    <Button
      type="button"
      variant="outline"
      className="self-start"
      disabled={isSigningOut}
      onClick={() => void signOut()}
    >
      {t('legal.gate.signOut')}
    </Button>
  );

  if (status.isPending) return <FormSkeleton />;
  if (status.isError || !status.data) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <ErrorState
          error={status.error}
          onRetry={() => void status.refetch()}
          isRetrying={status.isFetching}
        />
        {signOutButton}
      </div>
    );
  }

  const data = status.data;
  const waiting = data.needsParent;
  const upToDate = data.stale.length === 0 && !data.photoChanged;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <h1 ref={heading} tabIndex={-1} className="text-2xl outline-none">
        {waiting
          ? t('legal.gate.waiting.title')
          : upToDate
            ? t('legal.gate.upToDateTitle')
            : t('legal.gate.title')}
      </h1>
      {waiting ? (
        <>
          <InfoNotice tone="info">{t('legal.gate.waiting.body')}</InfoNotice>
          {data.stale.map((kind) => (
            <section key={kind} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
              <h2 className="text-base font-semibold">{t(`legal.gate.kinds.${kind}.heading`)}</h2>
              <ConsentDocuments kind={kind} catalogue={catalogue} paths={legalPaths} />
            </section>
          ))}
          {catalogue ? null : (
            <Link to={legalPaths.index} className="underline underline-offset-4">
              {t('legal.gate.allDocuments')}
            </Link>
          )}
          {signOutButton}
        </>
      ) : upToDate ? (
        <>
          <p className="text-muted-foreground">{t('legal.gate.upToDateBody')}</p>
          <Button asChild className="self-start">
            <Link to={next}>{t('legal.gate.continue')}</Link>
          </Button>
        </>
      ) : (
        <>
          <p className="text-muted-foreground">{t('legal.gate.intro')}</p>
          <AcceptForm
            status={data}
            catalogue={catalogue}
            onAccept={onAccept}
            pending={accept.isPending}
            paths={legalPaths}
          />
          {signOutButton}
        </>
      )}
    </div>
  );
}
