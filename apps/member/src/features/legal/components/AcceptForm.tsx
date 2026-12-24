import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isValidationError } from '@/data/errors';
import type { AcceptCurrentInput, ConsentStatus, StaleConsentKind } from '@/domain';

import { ConsentDocuments } from './ConsentDocuments';
import type { LegalCatalogue } from '../legalContent';
import { DEFAULT_LEGAL_PATHS, type LegalPaths } from '../legalPaths';

export interface AcceptFormProps {
  status: ConsentStatus;
  catalogue: LegalCatalogue | null;
  /** Rejects with the error to show; the page navigates on success. */
  onAccept: (input: AcceptCurrentInput) => Promise<unknown>;
  pending: boolean;
  paths?: LegalPaths;
}

/**
 * One required checkbox per stale kind (with its documents), an optional photo choice when its
 * version changed, and "Accept and continue", disabled until every listed required box is ticked.
 * The photo choice never blocks: unticked means the photo stays hidden (a decline row is recorded).
 */
export function AcceptForm({
  status,
  catalogue,
  onAccept,
  pending,
  paths = DEFAULT_LEGAL_PATHS,
}: AcceptFormProps) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<Partial<Record<StaleConsentKind, boolean>>>({});
  const [photo, setPhoto] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const allTicked = status.stale.every((kind) => ticked[kind] === true);

  useEffect(() => {
    if (error) alertRef.current?.focus();
  }, [error]);

  const submit = async () => {
    setError(null);
    try {
      await onAccept({
        kinds: [...status.stale],
        ...(status.photoChanged ? { photo } : {}),
      });
    } catch (caught) {
      setError(caught);
    }
  };

  const failure = error ? errorMessageKey(error) : null;
  const fieldKey = isValidationError(error) ? (error.fieldErrors.kinds ?? null) : null;

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (allTicked && !pending) void submit();
      }}
    >
      {status.stale.map((kind) => (
        <fieldset key={kind} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <legend className="px-1 text-base font-semibold">
            {t(`legal.gate.kinds.${kind}.heading`)}
          </legend>
          <ConsentDocuments kind={kind} catalogue={catalogue} paths={paths} />
          <div className="flex items-start gap-3">
            <Checkbox
              id={`accept-${kind}`}
              checked={ticked[kind] === true}
              onCheckedChange={(checked) =>
                setTicked((previous) => ({ ...previous, [kind]: checked === true }))
              }
              aria-required="true"
              className="mt-0.5"
            />
            <label htmlFor={`accept-${kind}`} className="leading-snug">
              {t(`legal.gate.kinds.${kind}.label`)}
              <span className="ml-2 text-sm text-muted-foreground">
                ({t('legal.gate.requiredLabel')})
              </span>
            </label>
          </div>
        </fieldset>
      ))}

      {status.photoChanged ? (
        <fieldset className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          <legend className="px-1 text-base font-semibold">{t('legal.gate.photo.heading')}</legend>
          <ConsentDocuments kind="photo" catalogue={catalogue} paths={paths} />
          <div className="flex items-start gap-3">
            <Checkbox
              id="accept-photo"
              checked={photo}
              onCheckedChange={(checked) => setPhoto(checked === true)}
              aria-describedby="accept-photo-hint"
              className="mt-0.5"
            />
            <label htmlFor="accept-photo" className="leading-snug">
              {t('legal.gate.photo.label')}
            </label>
          </div>
          <p id="accept-photo-hint" className="text-sm text-muted-foreground">
            {t('legal.gate.photo.hint')}
          </p>
        </fieldset>
      ) : null}

      {catalogue ? null : (
        <p className="text-sm">
          {t('legal.gate.documentsUnavailable')}{' '}
          <Link to={paths.index} className="underline underline-offset-4">
            {t('legal.gate.allDocuments')}
          </Link>
        </p>
      )}

      {failure ? (
        <Alert ref={alertRef} tabIndex={-1} variant="destructive" role="alert">
          <AlertTitle>{t('legal.gate.errorTitle')}</AlertTitle>
          <AlertDescription>{t(fieldKey ?? failure.key, failure.params)}</AlertDescription>
        </Alert>
      ) : null}

      {allTicked ? null : (
        <p className="text-sm text-muted-foreground">{t('legal.gate.needAll')}</p>
      )}
      <Button type="submit" className="self-start" disabled={!allTicked || pending}>
        {pending ? <Spinner aria-hidden="true" /> : null}
        {pending ? t('legal.gate.accepting') : t('legal.gate.accept')}
      </Button>
    </form>
  );
}
