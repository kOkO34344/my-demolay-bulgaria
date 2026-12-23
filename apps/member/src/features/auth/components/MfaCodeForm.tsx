import { CircleAlertIcon } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isValidationError } from '@/data/errors';

const CODE_PATTERN = /^\d{6}$/;

/** The message of a refused code: the typed key of an invalid code, else the generic one of the error. */
function failureKey(error: unknown): string {
  if (isValidationError(error) && error.fieldErrors.code) return error.fieldErrors.code;
  return errorMessageKey(error).key;
}

interface MfaCodeFormProps {
  submitLabel: string;
  submittingLabel: string;
  onSubmit: (code: string) => Promise<unknown>;
  disabled?: boolean;
}

/** One field for the 6-digit code of an authenticator app, with its own error line. */
export function MfaCodeForm({
  submitLabel,
  submittingLabel,
  onSubmit,
  disabled,
}: MfaCodeFormProps) {
  const { t } = useTranslation();
  const id = useId();
  const [code, setCode] = useState('');
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = code.replace(/\s/g, '');
    if (!CODE_PATTERN.test(trimmed)) {
      setErrorKey('mfa.errors.codeFormat');
      return;
    }
    setErrorKey(null);
    setPending(true);
    try {
      await onSubmit(trimmed);
    } catch (error) {
      setErrorKey(failureKey(error));
      setCode('');
    } finally {
      setPending(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
      {errorKey ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>{t(errorKey)}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{t('mfa.code.label')}</Label>
        <Input
          id={id}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          pattern="[0-9]*"
          placeholder={t('mfa.code.hint')}
          aria-invalid={errorKey ? true : undefined}
          className="max-w-48 text-center font-mono tracking-widest"
        />
      </div>
      <Button type="submit" disabled={pending || disabled} className="self-start">
        {pending ? <Spinner aria-hidden="true" /> : null}
        {pending ? submittingLabel : submitLabel}
      </Button>
    </form>
  );
}
