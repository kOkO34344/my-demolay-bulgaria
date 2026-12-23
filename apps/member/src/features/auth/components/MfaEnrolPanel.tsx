import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useStartMfaEnrolment, useVerifyMfaEnrolment } from '@/data/hooks';

import { MfaCodeForm } from './MfaCodeForm';

/**
 * Enrols an authenticator app: QR code and manual key, then the first code. Used by the forced
 * enrolment screen. On success the session is at aal2 and the gate lets the member in.
 */
export function MfaEnrolPanel() {
  const { t } = useTranslation();
  const start = useStartMfaEnrolment();
  const verify = useVerifyMfaEnrolment();
  const { mutate: startEnrolment } = start;
  const started = useRef(false);

  useEffect(() => {
    // One attempt per mount (React strict mode runs effects twice in development).
    if (started.current) return;
    started.current = true;
    startEnrolment();
  }, [startEnrolment]);

  const enrolment = start.data;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-muted-foreground">{t('mfa.enrol.intro')}</p>
      <ol className="flex list-decimal flex-col gap-2 pl-5">
        <li>{t('mfa.enrol.step1')}</li>
        <li>{t('mfa.enrol.step2')}</li>
        <li>{t('mfa.enrol.step3')}</li>
      </ol>

      {start.isPending ? (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Spinner aria-hidden="true" />
          {t('mfa.enrol.preparing')}
        </p>
      ) : null}

      {start.isError ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => start.mutate()}
        >
          {t('mfa.enrol.retry')}
        </Button>
      ) : null}

      {enrolment ? (
        <>
          <div className="flex flex-col items-start gap-3">
            <img
              src={enrolment.qrCode}
              alt={t('mfa.enrol.qrAlt')}
              width={192}
              height={192}
              className="size-48 rounded-md border bg-white p-2"
            />
            <div className="flex flex-col gap-1">
              <span className="text-sm text-muted-foreground">{t('mfa.enrol.secretLabel')}</span>
              <code className="rounded bg-muted px-2 py-1 font-mono text-sm break-all select-all">
                {enrolment.secret}
              </code>
            </div>
          </div>
          <MfaCodeForm
            submitLabel={t('mfa.enrol.submit')}
            submittingLabel={t('mfa.enrol.submitting')}
            onSubmit={(code) => verify.mutateAsync({ factorId: enrolment.factorId, code })}
          />
        </>
      ) : null}
    </div>
  );
}
