import { zodResolver } from '@hookform/resolvers/zod';
import { CircleAlertIcon, CircleCheckIcon, ClockIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  applyServerErrors,
  DateTime,
  FormErrorAlert,
  InfoNotice,
  SectionCard,
  TextField,
} from '@/components/common';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey } from '@/data/errors';
import { useConfirmPhoneChange, useRequestPhoneChange } from '@/data/hooks';
import type { CurrentMember } from '@/domain';
import { phoneChangeConfirmSchema, phoneChangeRequestSchema } from '@/domain/schemas';
import { phoneVerificationOn } from '@/lib/phoneVerification';

interface PhoneValues {
  phone: string;
}
interface CodeValues {
  code: string;
}

/**
 * The phone number is mandatory and changes only after the new number is confirmed with a code
 * (bug 6). While a change is pending the old number stays shown as verified. In the prototype no
 * SMS is sent: the code the request returns is shown on screen, for this visit only.
 */
export function PhoneVerification({
  member,
  canEdit,
}: {
  member: CurrentMember;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const withCode = phoneVerificationOn();
  const request = useRequestPhoneChange();
  const confirm = useConfirmPhoneChange();
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [smsSent, setSmsSent] = useState(false);
  const pending = member.pendingPhone;
  const currentRef = useRef<HTMLSpanElement>(null);
  const requestFormRef = useRef<HTMLFormElement>(null);
  const lastPending = useRef(pending);

  const phoneForm = useForm<PhoneValues>({
    resolver: zodResolver(phoneChangeRequestSchema),
    defaultValues: { phone: '' },
  });
  const codeForm = useForm<CodeValues>({
    resolver: zodResolver(phoneChangeConfirmSchema),
    defaultValues: { code: '' },
  });

  const { setFocus: focusCodeForm } = codeForm;
  // The next step appears above the button, and a confirmed code takes its form away: move the focus
  // along, but never away from something the person has moved on to.
  useEffect(() => {
    if (lastPending.current === pending) return;
    lastPending.current = pending;
    const active = document.activeElement;
    const focusLost = !active || active === document.body;
    if (pending) {
      if (focusLost || requestFormRef.current?.contains(active)) focusCodeForm('code');
    } else if (focusLost) {
      currentRef.current?.focus();
    }
  }, [pending, focusCodeForm]);

  const onRequest = phoneForm.handleSubmit(async (values) => {
    try {
      const ticket = await request.mutateAsync(values);
      if (ticket.delivery === 'saved') {
        // Email code only: the number is stored at once and stays unverified.
        phoneForm.reset({ phone: '' });
        toast.success(t('profile.phone.saved'));
        return;
      }
      // The simulated code exists in demo mode only; with the database the provider sends an SMS.
      setDemoCode(ticket.simulatedCode ?? null);
      setSmsSent(ticket.delivery === 'sms');
      phoneForm.reset({ phone: '' });
      codeForm.reset({ code: '' });
      toast.success(t('profile.phone.requested'));
    } catch (caught) {
      if (applyServerErrors(phoneForm, caught)) return;
      const { key, params } = errorMessageKey(caught);
      phoneForm.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  const onConfirm = codeForm.handleSubmit(async (values) => {
    try {
      await confirm.mutateAsync(values);
      setDemoCode(null);
      setSmsSent(false);
      codeForm.reset({ code: '' });
      toast.success(t('profile.phone.confirmed'));
    } catch (caught) {
      if (applyServerErrors(codeForm, caught)) return;
      const { key, params } = errorMessageKey(caught);
      codeForm.setError('root', { type: 'server', message: t(key, params) });
    }
  });

  return (
    <SectionCard
      id="phone"
      title={t('profile.phone.title')}
      description={t(withCode ? 'profile.phone.description' : 'profile.phone.descriptionEmailOnly')}
      className="scroll-mt-24"
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t('profile.phone.current')}</span>
          <span
            ref={currentRef}
            tabIndex={-1}
            className="flex flex-wrap items-center gap-2 rounded-sm font-medium focus-ring"
          >
            <span>{member.private.phone ?? t('profile.phone.none')}</span>
            {member.private.phone && member.private.phoneVerifiedAt ? (
              <span className="inline-flex items-center gap-1 text-success-soft-foreground">
                <CircleCheckIcon aria-hidden="true" className="size-4" />
                {t('profile.phone.verified')}
              </span>
            ) : null}
            {member.private.phone && !member.private.phoneVerifiedAt ? (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <CircleAlertIcon aria-hidden="true" className="size-4" />
                {t('profile.phone.unverified')}
              </span>
            ) : null}
          </span>
          {member.private.phoneVerifiedAt ? (
            <span className="text-muted-foreground">
              {t('profile.phone.verifiedOn')}{' '}
              <DateTime value={member.private.phoneVerifiedAt} format="dateLong" />
            </span>
          ) : null}
        </div>

        {pending ? (
          <InfoNotice
            tone="warning"
            title={t('profile.phone.pendingTitle')}
            icon={ClockIcon}
            role="status"
          >
            <p>{t('profile.phone.pendingNumber', { phone: pending.phone })}</p>
            <p>{t('profile.phone.pendingHint')}</p>
            {smsSent ? <p>{t('profile.phone.smsNote')}</p> : null}
            <p>
              {pending.attemptsLeft === null
                ? null
                : `${t('profile.phone.attemptsLeft', { count: pending.attemptsLeft })} `}
              {t('profile.phone.expires')} <DateTime value={pending.expiresAt} format="time" />
            </p>
          </InfoNotice>
        ) : null}

        {pending && demoCode ? (
          <InfoNotice tone="demo" role="status">
            <p className="font-semibold">{t('profile.phone.demoCode', { code: demoCode })}</p>
            <p>{t('profile.phone.demoNote')}</p>
          </InfoNotice>
        ) : null}

        {pending && canEdit ? (
          <Form {...codeForm}>
            <form
              noValidate
              onSubmit={(event) => void onConfirm(event)}
              className="flex flex-col gap-3"
            >
              <FormErrorAlert message={codeForm.formState.errors.root?.message} />
              <TextField
                control={codeForm.control}
                name="code"
                label={t('profile.phone.codeLabel')}
                description={t('profile.phone.codeDescription')}
                required
                inputProps={{
                  autoComplete: 'one-time-code',
                  inputMode: 'numeric',
                  maxLength: 6,
                }}
              />
              <div>
                <Button type="submit" disabled={confirm.isPending}>
                  {confirm.isPending ? <Spinner aria-hidden="true" /> : null}
                  {confirm.isPending ? t('profile.phone.confirming') : t('profile.phone.confirm')}
                </Button>
              </div>
            </form>
          </Form>
        ) : null}

        {canEdit ? (
          <Form {...phoneForm}>
            <form
              ref={requestFormRef}
              noValidate
              onSubmit={(event) => void onRequest(event)}
              className="flex flex-col gap-3"
            >
              <FormErrorAlert message={phoneForm.formState.errors.root?.message} />
              <TextField
                control={phoneForm.control}
                name="phone"
                label={t('profile.phone.newLabel')}
                required
                inputProps={{ type: 'tel', autoComplete: 'tel', inputMode: 'tel' }}
              />
              <div>
                <Button type="submit" variant="outline" disabled={request.isPending}>
                  {request.isPending ? <Spinner aria-hidden="true" /> : null}
                  {request.isPending
                    ? t(withCode ? 'profile.phone.requesting' : 'profile.phone.saving')
                    : t(withCode ? 'profile.phone.request' : 'profile.phone.save')}
                </Button>
              </div>
            </form>
          </Form>
        ) : null}
      </div>
    </SectionCard>
  );
}
