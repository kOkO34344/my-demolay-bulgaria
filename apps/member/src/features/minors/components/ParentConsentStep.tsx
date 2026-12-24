import { CircleCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { InfoNotice } from '@/components/common/InfoNotice';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useCurrentMember, useGiveParentConsent } from '@/data/hooks';
import { CONSENT_DOCUMENT_VERSIONS, type ID, type LocalizedText } from '@/domain';
import { ConsentBoxes } from '@/features/claim/components/ConsentBox';
import { useLocalized } from '@/i18n/public';

import { firstNameOf } from '../minorReview';

interface ChildState {
  /** The consent is on file now. */
  given: boolean;
  /** The child is 14 or older: their own consent counts. */
  own: boolean;
}

function ChildConsent({
  childId,
  name,
  consent,
  state,
  onState,
}: {
  childId: ID;
  name: LocalizedText;
  consent: 'needed' | 'given' | 'not_needed' | undefined;
  state: ChildState | undefined;
  onState: (state: ChildState) => void;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const give = useGiveParentConsent();
  const [error, setError] = useState<unknown>(null);
  const form = useForm<{ terms: boolean; privacy: boolean }>({
    defaultValues: { terms: false, privacy: false },
  });
  const first = firstNameOf(text(name));

  const submit = form.handleSubmit(async ({ terms, privacy }) => {
    if (!terms || !privacy) {
      if (!terms) form.setError('terms', { message: 'legal.boxes.errors.terms' });
      if (!privacy) form.setError('privacy', { message: 'legal.boxes.errors.privacy' });
      return;
    }
    setError(null);
    try {
      await give.mutateAsync(childId);
      toast.success(t('minors.parent.given'));
      onState({ given: true, own: false });
    } catch (caught) {
      // A child of 14 or more gives their own consent: the parent only sees the status.
      if (errorMessageKey(caught).key === 'peopleDb.errors.childGivesOwnConsent') {
        onState({ given: false, own: true });
      } else {
        setError(caught);
      }
    }
  });
  const failure = error ? errorMessageKey(error) : null;

  return (
    <section
      aria-labelledby={`parent-consent-${childId}`}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4"
    >
      <h2 id={`parent-consent-${childId}`} className="font-sans text-base font-bold">
        {t('minors.parent.childHeading', { name: first })}
      </h2>
      {state?.own || (!state?.given && (consent ?? 'not_needed') === 'not_needed') ? (
        <InfoNotice tone="info">{t('minors.parent.ownConsent', { name: first })}</InfoNotice>
      ) : state?.given || consent === 'given' ? (
        <p role="status" className="flex items-center gap-2 text-sm font-medium">
          <CircleCheckIcon aria-hidden="true" className="size-4 text-success-soft-foreground" />
          {t('minors.parent.given')}
        </p>
      ) : (
        <Form {...form}>
          <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">
              {t('minors.parent.onBehalf', { name: first })}
            </p>
            {/* The photo choice is not offered here: `parent_consent_give` does not take one. */}
            <ConsentBoxes
              control={form.control}
              names={{ terms: 'terms', privacy: 'privacy' }}
              onCheckedChange={(kind) => form.clearErrors(kind === 'terms' ? 'terms' : 'privacy')}
              versions={CONSENT_DOCUMENT_VERSIONS}
            />
            {failure ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{t(failure.key, failure.params)}</AlertDescription>
              </Alert>
            ) : null}
            <Button type="submit" className="self-start" disabled={give.isPending}>
              {give.isPending ? <Spinner aria-hidden="true" /> : null}
              {give.isPending ? t('minors.parent.giving') : t('minors.parent.give')}
            </Button>
          </form>
        </Form>
      )}
    </section>
  );
}

/**
 * The parent's side of a minor's signup, `/welcome?step=parent-consent`: what the child is waiting
 * for. For a child under 14 the parent sees the same single consent box "on behalf of" the child's
 * first name; for one of 14 or more the child gives their own consent and the parent only sees the
 * status. Only first names are shown, and no toast or message carries one.
 */
export function ParentConsentStep({ onDone }: { onDone?: () => void }) {
  const { t } = useTranslation();
  const member = useCurrentMember();
  const [states, setStates] = useState<Record<ID, ChildState>>({});
  const children = member.data?.linkedMembers ?? [];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t('minors.parent.intro')}</p>
      {children.length === 0 ? (
        <InfoNotice tone="neutral">{t('minors.parent.noChild')}</InfoNotice>
      ) : (
        children.map((child) => (
          <ChildConsent
            key={child.id}
            childId={child.id}
            name={child.displayName}
            consent={child.parentConsent}
            state={states[child.id]}
            onState={(state) => setStates((current) => ({ ...current, [child.id]: state }))}
          />
        ))
      )}
      <p className="text-sm text-muted-foreground">{t('minors.parent.pending')}</p>
      {onDone ? (
        <Button type="button" variant="outline" className="self-start" onClick={onDone}>
          {t('minors.parent.continue')}
        </Button>
      ) : null}
    </div>
  );
}
