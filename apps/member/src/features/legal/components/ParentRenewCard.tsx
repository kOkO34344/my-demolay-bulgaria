import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useCurrentMember, useParentRenewConsent } from '@/data/hooks';
import type { ID } from '@/domain';
import { firstNameOf } from '@/features/minors/minorReview';
import { useLocalized } from '@/i18n/public';

import { ConsentDocuments } from './ConsentDocuments';
import { STALE_BUNDLES } from './staleBundles';
import type { LegalCatalogue } from '../legalContent';
import { useLegalCatalogue } from '../useLegalCatalogue';

/** Answers that mean there is nothing left for the parent to do for this child. */
const DONE_KEYS = new Set([
  'legalDb.errors.nothingToRenew',
  'peopleDb.errors.childGivesOwnConsent',
]);

export interface ParentRenewCardProps {
  childId: ID;
  /** The first name the parent already sees in their linked-children list, nothing else. */
  firstName: string;
  catalogue?: LegalCatalogue;
}

/**
 * "{child} needs your confirmation of the updated documents": the document links and one Confirm
 * button for a child under 14. The text carries the first name only (no age, no birth date).
 * Addressed to the parent, so it speaks in the polite form.
 */
export function ParentRenewCard({ childId, firstName, catalogue: override }: ParentRenewCardProps) {
  const { t } = useTranslation();
  const renew = useParentRenewConsent();
  const { catalogue } = useLegalCatalogue(override);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (done) return null;

  const confirm = async () => {
    setError(null);
    try {
      await renew.mutateAsync({ childId });
      toast.success(t('legal.gate.parent.done', { name: firstName }));
      setDone(true);
    } catch (caught) {
      if (DONE_KEYS.has(errorMessageKey(caught).key)) setDone(true);
      else setError(caught);
    }
  };
  const failure = error ? errorMessageKey(error) : null;
  const headingId = `renew-${childId}`;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-info/30 bg-info-soft p-4 text-info-soft-foreground"
    >
      <h2 id={headingId} className="font-sans text-base font-bold">
        {t('legal.gate.parent.title', { name: firstName })}
      </h2>
      <p className="text-sm">{t('legal.gate.parent.body', { name: firstName })}</p>
      {STALE_BUNDLES.map((kind) => (
        <ConsentDocuments key={kind} kind={kind} catalogue={catalogue} />
      ))}
      {failure ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{t('legal.gate.parent.errorTitle')}</AlertTitle>
          <AlertDescription>{t(failure.key, failure.params)}</AlertDescription>
        </Alert>
      ) : null}
      <Button
        type="button"
        className="self-start"
        disabled={renew.isPending}
        onClick={() => void confirm()}
      >
        {renew.isPending ? <Spinner aria-hidden="true" /> : null}
        {renew.isPending ? t('legal.gate.parent.confirming') : t('legal.gate.parent.confirm')}
      </Button>
    </section>
  );
}

/**
 * The cards of every linked child under 14 who may need a renewal: shown on the home page and the
 * profile of a parent. The demo backend says which child is stale; the database does not yet, so
 * there the card shows for every child under 14 whose consents a parent gave, and Confirm answers
 * "nothing to renew" with the card gone.
 */
export function ParentRenewCards({ catalogue }: { catalogue?: LegalCatalogue }) {
  const member = useCurrentMember();
  const { text } = useLocalized();
  const children = (member.data?.linkedMembers ?? []).filter(
    (child) => child.parentConsent === 'given' && child.consentStale !== false,
  );
  if (children.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {children.map((child) => (
        <ParentRenewCard
          key={child.id}
          childId={child.id}
          firstName={firstNameOf(text(child.displayName))}
          catalogue={catalogue}
        />
      ))}
    </div>
  );
}
