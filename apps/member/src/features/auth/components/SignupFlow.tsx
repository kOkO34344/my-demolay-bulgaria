import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeftIcon, CircleAlertIcon, MailIcon, SmartphoneIcon } from 'lucide-react';
import { REGEXP_ONLY_DIGITS } from 'input-otp';
import { z } from 'zod';
import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch, type FieldPath, type UseFormReturn } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import {
  SIGNUP_STEPS,
  signupStepSchemas,
  signupVerifySchema,
  useLoginIdentifierKind,
  zodFieldErrors,
  type SignupFormValues,
  type SignupStep,
  type SignupVerifyFormValues,
} from '@/auth';
import { PasswordField, SelectField, TextField } from '@/components/common/FormFields';
import { InfoNotice } from '@/components/common/InfoNotice';
import { KeyValueList } from '@/components/common/KeyValueList';
import { SuccessCheck } from '@/components/common/SuccessCheck';
import { useDocumentTitleOverride } from '@/components/common/useDocumentTitleOverride';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Spinner } from '@/components/ui/spinner';
import { ApiUnavailableError, errorMessageKey, isNotFound, isValidationError } from '@/data/errors';
import {
  useLogin,
  useResendSignupCodes,
  useSignupOptions,
  useStartSignup,
  useVerifySignup,
} from '@/data/hooks';
import {
  MEMBER_TYPES,
  type InvitationPreview,
  type SignupInput,
  type SignupResult,
  type SignupTicket,
} from '@/domain';
import { needsParentConsent } from '@/domain/rules/people';
import { labelKeys } from '@/i18n/labels';
import { phoneVerificationOn } from '@/lib/phoneVerification';

import { humanCheckEnabled } from '@/lib/humanCheck';

import { HumanCheck } from './HumanCheck';
import { toSofiaDateKey, useFormatters, useLocalized } from '@/i18n/public';
import { clock } from '@/lib/clock';
import { paths } from '@/lib/routes';
import { cn } from '@/lib/utils';

import { ClaimIntro } from '@/features/claim/components/ClaimIntro';
import { ConsentBox } from '@/features/claim/components/ConsentBox';
import { ParentEmailField } from '@/features/claim/components/ParentEmailField';
import {
  PARENT_EMAIL_SAME_KEY,
  claimDetailsProblems,
  claimNeedsParentEmail,
  claimUnderParentConsentAge,
  parentEmailDomain,
} from '@/features/claim/claimForm';

import { AuthLayout } from './AuthLayout';
import { PasswordRules } from './PasswordRules';

type Stage = SignupStep | 'verify' | 'done';

/** The form's values: the signup fields and, for a minor's claim, the parent's email. */
type FlowValues = SignupFormValues & { parentEmail: string };

/**
 * From an invitation the server decides the email, member type and chapter. The preview does not
 * carry them, so the form holds these stand-ins to pass its own validation; `toInput` never sends
 * them.
 */
const INVITED_CHAPTER = 'invited';
const INVITED_EMAIL = 'invited@example.org';

/** The email code is always required, also for an invitation. */
const verifySchema = signupVerifySchema.extend({
  emailCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, { error: 'validation.invalidCode' }),
});

/** The phone code is asked for only when the ticket says a text was sent. */
const verifySchemaFor = (phoneCode: boolean) =>
  phoneCode
    ? verifySchema.extend({
        phoneCode: z
          .string()
          .trim()
          .regex(/^\d{6}$/, { error: 'validation.invalidCode' }),
      })
    : verifySchema;

/** Fields on each form step (server errors jump back to the step that holds the field). */
const STEP_FIELDS: Record<SignupStep, Array<FieldPath<FlowValues>>> = {
  details: [
    'memberType',
    'firstName',
    'lastName',
    'birthDate',
    'chapterId',
    'demId',
    'childDemId',
    'parentEmail',
  ],
  account: ['email', 'phone', 'password', 'confirmPassword'],
  consent: ['consents.privacy', 'consents.terms', 'consents.photo'],
};

const TOTAL_STEPS = SIGNUP_STEPS.length + 1;

const EMPTY: FlowValues = {
  memberType: '',
  firstName: '',
  lastName: '',
  birthDate: '',
  chapterId: '',
  demId: '',
  childDemId: '',
  parentEmail: '',
  email: '',
  phone: '',
  password: '',
  confirmPassword: '',
  consents: { privacy: false, terms: false, photo: false },
};

function stepOfField(path: string): SignupStep {
  return (
    SIGNUP_STEPS.find((step) => STEP_FIELDS[step].some((field) => path.startsWith(field))) ??
    'details'
  );
}

function toInput(
  values: FlowValues,
  invitation: InvitationPreview | null,
  invitationToken: string | null,
  language: 'bg' | 'en',
): SignupInput {
  const isParent = values.memberType === 'parent';
  if (invitation?.kind === 'claim') {
    // A claim link: the names, type, chapter, DeM ID and email come from the person record at the
    // server. Only what the person typed goes along: the birth date the record lacks, the parent.
    const parentEmail = claimNeedsParentEmail(invitation, values.birthDate, clock.now())
      ? values.parentEmail.trim()
      : null;
    return {
      invitationToken,
      language,
      memberType: invitation.memberType,
      firstName: invitation.firstName ?? '',
      lastName: '',
      email: '',
      phone: values.phone,
      birthDate: invitation.needsBirthDate ? values.birthDate : '',
      chapterId: '',
      demId: null,
      childDemId: null,
      password: values.password,
      consents: values.consents,
      parentEmail,
    };
  }
  return {
    invitationToken: invitation ? invitationToken : null,
    language,
    memberType: values.memberType || 'active',
    firstName: values.firstName,
    lastName: values.lastName,
    // From an invitation the server takes the email, type and chapter from the invitation itself.
    email: invitation ? '' : values.email,
    phone: values.phone,
    birthDate: values.birthDate,
    chapterId: invitation ? '' : values.chapterId,
    demId: isParent ? null : values.demId || null,
    childDemId: isParent ? values.childDemId || null : null,
    password: values.password,
    consents: values.consents,
  };
}

function valuesFor(invitation: InvitationPreview | null): FlowValues {
  if (!invitation) return EMPTY;
  return {
    ...EMPTY,
    // Nothing about the invitee is prefilled (logic bug 8): names and DeM IDs are typed.
    memberType: invitation.memberType,
    chapterId: INVITED_CHAPTER,
    email: INVITED_EMAIL,
  };
}

/** The claim's details step: only the birth date the record lacks and the parent's email. */
function validateClaimDetails(form: UseFormReturn<FlowValues>, claim: InvitationPreview): boolean {
  for (const field of STEP_FIELDS.details) form.clearErrors(field);
  const values = form.getValues();
  const problems = claimDetailsProblems(claim, values, clock.now());
  const entries = Object.entries(problems) as Array<['birthDate' | 'parentEmail', string]>;
  for (const [path, message] of entries) form.setError(path, { type: 'validate', message });
  const first = entries[0]?.[0];
  if (first) form.setFocus(first);
  return entries.length === 0;
}

/** Validates one step with its own schema and shows its errors (focusing the first one). */
function validateStep(form: UseFormReturn<FlowValues>, step: SignupStep): boolean {
  for (const field of STEP_FIELDS[step]) form.clearErrors(field);
  const result = signupStepSchemas[step].safeParse(form.getValues());
  if (result.success) return true;
  const errors = Object.entries(zodFieldErrors(result.error));
  for (const [path, message] of errors) {
    form.setError(path as FieldPath<FlowValues>, { type: 'validate', message });
  }
  const first = STEP_FIELDS[step].find((field) => errors.some(([path]) => path === field));
  if (first) form.setFocus(first);
  return false;
}

function MemberTypeField({ form }: { form: UseFormReturn<FlowValues> }) {
  const { t } = useTranslation();
  return (
    <FormField
      control={form.control}
      name="memberType"
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t('signup.fields.memberType')}</FormLabel>
          <FormControl>
            <RadioGroup
              ref={field.ref}
              value={field.value}
              onValueChange={field.onChange}
              className="gap-2"
              aria-required
            >
              {MEMBER_TYPES.map((type) => (
                <label
                  key={type}
                  htmlFor={`signup-member-type-${type}`}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border bg-card p-3 focus-within:ring-2 focus-within:ring-ring',
                    field.value === type && 'border-primary bg-accent',
                  )}
                >
                  <RadioGroupItem id={`signup-member-type-${type}`} value={type} className="mt-1" />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-bold">{t(labelKeys.memberType(type))}</span>
                    <span className="text-sm text-muted-foreground">
                      {t(`signup.memberTypes.${type}`)}
                    </span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** The invited member type and chapter: fixed by the invitation, shown for confirmation. */
function InvitedFacts({ invitation }: { invitation: InvitationPreview }) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  return (
    <KeyValueList
      layout="rows"
      className="rounded-lg border bg-card p-4"
      items={[
        {
          id: 'type',
          label: t('signup.fields.memberType'),
          value: t(labelKeys.memberType(invitation.memberType)),
        },
        {
          id: 'chapter',
          label:
            invitation.memberType === 'parent'
              ? t('signup.fields.childChapter')
              : t('signup.fields.chapter'),
          value: text(invitation.chapterName),
        },
      ]}
    />
  );
}

/** The claim variant of the first step: the preview, then only what the record is missing. */
function ClaimDetailsStep({
  form,
  invitation,
}: {
  form: UseFormReturn<FlowValues>;
  invitation: InvitationPreview;
}) {
  const { t } = useTranslation();
  const birthDate = useWatch({ control: form.control, name: 'birthDate' });
  const parentEmailNeeded = claimNeedsParentEmail(invitation, birthDate, clock.now());
  const minor = invitation.needsBirthDate ? parentEmailNeeded : invitation.isMinor;
  return (
    <div className="flex flex-col gap-5">
      <ClaimIntro preview={invitation} minor={minor} />
      {invitation.needsBirthDate ? (
        <TextField
          control={form.control}
          name="birthDate"
          label={t('common.labels.birthDate')}
          description={t('claim.birthDate.hint')}
          required
          inputProps={{ type: 'date', autoComplete: 'bday', max: toSofiaDateKey(clock.now()) }}
        />
      ) : null}
      {parentEmailNeeded ? <ParentEmailField control={form.control} name="parentEmail" /> : null}
    </div>
  );
}

function DetailsStep({
  form,
  invitation,
}: {
  form: UseFormReturn<FlowValues>;
  invitation: InvitationPreview | null;
}) {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const options = useSignupOptions();
  const memberType = useWatch({ control: form.control, name: 'memberType' });
  const isParent = memberType === 'parent';

  return (
    <div className="flex flex-col gap-5">
      {invitation ? <InvitedFacts invitation={invitation} /> : <MemberTypeField form={form} />}
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          control={form.control}
          name="firstName"
          label={t('common.labels.firstName')}
          required
          inputProps={{ autoComplete: 'given-name' }}
        />
        <TextField
          control={form.control}
          name="lastName"
          label={t('common.labels.lastName')}
          required
          inputProps={{ autoComplete: 'family-name' }}
        />
      </div>
      <TextField
        control={form.control}
        name="birthDate"
        label={t('common.labels.birthDate')}
        description={t('signup.fields.birthDateHint')}
        required
        inputProps={{ type: 'date', autoComplete: 'bday', max: toSofiaDateKey(clock.now()) }}
      />
      {invitation ? null : (
        <SelectField
          control={form.control}
          name="chapterId"
          label={isParent ? t('signup.fields.childChapter') : t('signup.fields.chapter')}
          placeholder={t('signup.fields.chapterPlaceholder')}
          required
          disabled={!options.data}
          options={(options.data?.chapters ?? []).map((chapter) => ({
            value: chapter.id,
            label: text(chapter.name),
          }))}
        />
      )}
      {isParent ? (
        <TextField
          key="childDemId"
          control={form.control}
          name="childDemId"
          label={t('signup.fields.childDemId')}
          description={t('signup.fields.childDemIdHint')}
          required
          inputProps={{ autoCapitalize: 'characters', autoComplete: 'off', spellCheck: false }}
        />
      ) : (
        <TextField
          key="demId"
          control={form.control}
          name="demId"
          label={t('signup.fields.demId')}
          description={t('signup.fields.demIdHint')}
          required
          inputProps={{ autoCapitalize: 'characters', autoComplete: 'off', spellCheck: false }}
        />
      )}
    </div>
  );
}

function AccountStep({
  form,
  invitation,
}: {
  form: UseFormReturn<FlowValues>;
  invitation: InvitationPreview | null;
}) {
  const { t } = useTranslation();
  // Only the mock backend makes the email the username; the database gives out its own handle.
  const byEmail = useLoginIdentifierKind() === 'email';
  const password = useWatch({ control: form.control, name: 'password' });
  return (
    <div className="flex flex-col gap-5">
      {invitation ? (
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{t('common.labels.email')}</span>
          <span className="break-all">{invitation.emailHint}</span>
          <p className="text-sm text-muted-foreground">{t('invitations.accept.emailFixed')}</p>
        </div>
      ) : (
        <TextField
          control={form.control}
          name="email"
          label={t('common.labels.email')}
          description={t(byEmail ? 'authSupabase.signup.emailHint' : 'signup.fields.emailHint')}
          required
          inputProps={{ type: 'email', autoComplete: 'email', spellCheck: false }}
        />
      )}
      <TextField
        control={form.control}
        name="phone"
        label={t('common.labels.phone')}
        description={t('signup.fields.phoneHint')}
        required
        inputProps={{ type: 'tel', autoComplete: 'tel', inputMode: 'tel' }}
      />
      <div className="flex flex-col gap-3">
        <PasswordField
          control={form.control}
          name="password"
          label={t('common.labels.password')}
          autoComplete="new-password"
          required
        />
        <PasswordRules value={password} />
      </div>
      <PasswordField
        control={form.control}
        name="confirmPassword"
        label={t('signup.fields.confirmPassword')}
        autoComplete="new-password"
        required
      />
    </div>
  );
}

function ConsentStep({
  form,
  parentConfirms,
}: {
  form: UseFormReturn<FlowValues>;
  /** Under 14: a parent gives the consents (decision 9). */
  parentConfirms: boolean;
}) {
  const { t } = useTranslation();
  const options = useSignupOptions();
  return (
    <div className="flex flex-col gap-5">
      <InfoNotice tone="demo">{t('signup.consent.placeholderDocuments')}</InfoNotice>
      <ConsentBox
        control={form.control}
        name="consents.privacy"
        versions={options.data?.consentVersions}
        parentConfirms={parentConfirms}
        onCheckedChange={(checked) => {
          // One box, three consents: the form writes all of them from it.
          form.setValue('consents.terms', checked);
          form.setValue('consents.photo', checked);
        }}
      />
    </div>
  );
}

function CodeField({
  form,
  name,
  label,
}: {
  form: UseFormReturn<SignupVerifyFormValues>;
  name: 'emailCode' | 'phoneCode';
  label: string;
}) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <InputOTP
              maxLength={6}
              pattern={REGEXP_ONLY_DIGITS}
              inputMode="numeric"
              autoComplete="one-time-code"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              ref={field.ref}
              name={field.name}
            >
              <InputOTPGroup>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <InputOTPSlot
                    key={index}
                    index={index}
                    className="size-11 bg-card text-base font-semibold"
                  />
                ))}
              </InputOTPGroup>
            </InputOTP>
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

function VerifyStep({
  ticket,
  emailLabel,
  onReissue,
  onVerified,
  onRestart,
}: {
  ticket: SignupTicket;
  /** The address the email code went to (a masked hint for an invitation). */
  emailLabel: string;
  onReissue: (ticket: SignupTicket) => void;
  onVerified: (result: SignupResult) => void;
  onRestart: () => void;
}) {
  const { t } = useTranslation();
  const { time } = useFormatters();
  const verify = useVerifySignup();
  const resend = useResendSignupCodes();
  const [error, setError] = useState<string | null>(null);
  const [mustRestart, setMustRestart] = useState(false);
  const [humanToken, setHumanToken] = useState<string | null>(null);
  const [humanReset, setHumanReset] = useState(0);
  const form = useForm<SignupVerifyFormValues>({
    resolver: zodResolver(verifySchemaFor(ticket.phoneCode)),
    defaultValues: { signupId: ticket.signupId, emailCode: '', phoneCode: '' },
  });

  const onSubmit = async (values: SignupVerifyFormValues) => {
    setError(null);
    try {
      const result = await verify.mutateAsync(values);
      onVerified(result);
    } catch (caught) {
      if (isNotFound(caught)) {
        setMustRestart(true);
        setError(t('signup.errors.expired'));
        return;
      }
      if (isValidationError(caught) && caught.formErrorKey === 'signup.errors.tooManyAttempts') {
        setMustRestart(true);
        setError(t(caught.formErrorKey));
        return;
      }
      if (isValidationError(caught) && Object.keys(caught.fieldErrors).length > 0) {
        for (const [path, message] of Object.entries(caught.fieldErrors)) {
          form.setError(path as 'emailCode' | 'phoneCode', { type: 'server', message });
        }
        return;
      }
      const { key, params } = errorMessageKey(caught);
      setError(t(key, params));
    }
  };

  const reissue = async () => {
    setError(null);
    try {
      const next = await resend.mutateAsync({
        signupId: ticket.signupId,
        humanToken: humanToken ?? undefined,
      });
      form.reset({ signupId: next.signupId, emailCode: '', phoneCode: '' });
      onReissue(next);
    } catch (caught) {
      if (isNotFound(caught)) {
        setMustRestart(true);
        setError(t('signup.errors.expired'));
        return;
      }
      const { key, params } = errorMessageKey(caught);
      setError(t(key, params));
    } finally {
      // A token works once.
      setHumanReset((n) => n + 1);
    }
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
        {ticket.delivery === 'simulated' ? (
          <InfoNotice tone="demo" icon={MailIcon} title={t('signup.verify.simulatedTitle')}>
            <p>
              {t(
                ticket.phoneCode
                  ? 'signup.verify.simulatedBody'
                  : 'signup.verify.simulatedBodyEmail',
              )}
            </p>
            <p className="mt-2 flex items-center gap-2 text-foreground">
              <MailIcon aria-hidden="true" className="size-4" />
              {t('signup.verify.emailCode')}:{' '}
              <strong className="text-lg tracking-[0.2em] tabular-nums-lining">
                {ticket.simulatedEmailCode}
              </strong>
            </p>
            {ticket.phoneCode ? (
              <p className="mt-1 flex items-center gap-2 text-foreground">
                <SmartphoneIcon aria-hidden="true" className="size-4" />
                {t('signup.verify.phoneCode')}:{' '}
                <strong className="text-lg tracking-[0.2em] tabular-nums-lining">
                  {ticket.simulatedPhoneCode}
                </strong>
              </p>
            ) : null}
            <p className="mt-2 text-muted-foreground">
              {t('signup.verify.codesExpire', { time: time(ticket.expiresAt) })}
            </p>
          </InfoNotice>
        ) : (
          <InfoNotice icon={MailIcon} title={t('signup.verify.sentTitle')}>
            <p>{t(ticket.phoneCode ? 'signup.verify.sentBody' : 'signup.verify.sentBodyEmail')}</p>
            <p className="mt-2 text-muted-foreground">
              {t('signup.verify.codesExpire', { time: time(ticket.expiresAt) })}
            </p>
          </InfoNotice>
        )}
        {error ? (
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <CodeField
          form={form}
          name="emailCode"
          label={t('signup.verify.emailCodeLabel', { email: emailLabel })}
        />
        {ticket.phoneCode ? (
          <CodeField
            form={form}
            name="phoneCode"
            label={t('signup.verify.phoneCodeLabel', { phone: ticket.phone })}
          />
        ) : null}
        {mustRestart ? (
          <Button type="button" size="lg" className="w-full" onClick={onRestart}>
            {t('signup.verify.startAgain')}
          </Button>
        ) : (
          <>
            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={form.formState.isSubmitting}
            >
              {form.formState.isSubmitting ? <Spinner aria-hidden="true" /> : null}
              {t('signup.verify.confirm')}
            </Button>
            <Button
              type="button"
              variant="link"
              className="self-start"
              onClick={() => void reissue()}
              disabled={resend.isPending || (humanCheckEnabled() && !humanToken)}
            >
              {t('signup.verify.resend')}
            </Button>
            <HumanCheck onToken={setHumanToken} resetSignal={humanReset} />
          </>
        )}
      </form>
    </Form>
  );
}

/**
 * Signup flow (docs/BRIEF.md › Login): about you → account → consent → confirm email and phone
 * → waiting for verification. Each form step is validated on its own; server
 * errors send the member back to the step that holds the field. From an invitation the type,
 * chapter and email come from the invitation (nothing about the invitee is prefilled), both codes
 * are still confirmed, and a pre-approved invitation ends with an account that is ready to use.
 */
export function SignupFlow({
  invitation = null,
  invitationToken = null,
}: {
  invitation?: InvitationPreview | null;
  /** The token of the link, read once from the route by the invitation page. */
  invitationToken?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const { text } = useLocalized();
  const [stage, setStage] = useState<Stage>('details');
  const [ticket, setTicket] = useState<SignupTicket | null>(null);
  const [result, setResult] = useState<SignupResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const claim = invitation?.kind === 'claim' ? invitation : null;
  const byEmail = useLoginIdentifierKind() === 'email';
  /** The wording key for the email-code-only variant (DECISIONS 2026-12-23). */
  const variant = (key: string) => (phoneVerificationOn() ? key : `${key}Email`);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const isFirstStage = useRef(true);
  const start = useStartSignup();
  const [humanToken, setHumanToken] = useState<string | null>(null);
  const [humanReset, setHumanReset] = useState(0);
  const login = useLogin();
  const form = useForm<FlowValues>({ defaultValues: valuesFor(invitation) });

  useDocumentTitleOverride(invitation ? t('invitations.accept.title') : t('signup.title'));

  // Fixing a field clears its error straight away.
  useEffect(
    () =>
      form.subscribe({
        formState: { values: true },
        callback: ({ name }) => {
          const field = name as FieldPath<FlowValues> | undefined;
          if (field && form.getFieldState(field).error) form.clearErrors(field);
        },
      }),
    [form],
  );

  useEffect(() => {
    if (isFirstStage.current) {
      isFirstStage.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [stage]);

  const stepIndex =
    stage === 'verify' || stage === 'done' ? TOTAL_STEPS : SIGNUP_STEPS.indexOf(stage) + 1;

  const next = () => {
    if (stage === 'details') {
      const valid = claim ? validateClaimDetails(form, claim) : validateStep(form, 'details');
      if (valid) setStage('account');
    } else if (stage === 'account' && validateStep(form, 'account')) setStage('consent');
  };

  // The claimant's own age, from the record or the date they typed: a minor is not opened by the link.
  const birthDate = useWatch({ control: form.control, name: 'birthDate' });
  const claimParentEmail = claim ? claimNeedsParentEmail(claim, birthDate, clock.now()) : false;
  const parentConfirms = claim
    ? claimUnderParentConsentAge(claim, birthDate, clock.now())
    : needsParentConsent(birthDate.trim() === '' ? null : birthDate, clock.now());

  /** A claim that opened the account at once signs in with the password just chosen. */
  const finish = async (verified: SignupResult) => {
    setResult(verified);
    setStage('done');
    if (claim && verified.status === 'active' && verified.username) {
      try {
        await login.mutateAsync({
          username: verified.username,
          password: form.getValues('password'),
          remember: false,
        });
        setSignedIn(true);
      } catch {
        // The sign-in link on the last page still works.
      }
    }
  };

  const back = () => {
    if (stage === 'account') setStage('details');
    else if (stage === 'consent') setStage('account');
  };

  const submit = async () => {
    setFormError(null);
    if (!validateStep(form, 'consent')) return;
    try {
      const language = i18n.language.startsWith('bg') ? 'bg' : 'en';
      setTicket(
        await start.mutateAsync({
          input: toInput(form.getValues(), invitation, invitationToken, language),
          humanToken: humanToken ?? undefined,
        }),
      );
      setStage('verify');
    } catch (caught) {
      if (caught instanceof ApiUnavailableError) {
        setFormError(t('signup.errors.notConnected'));
        return;
      }
      if (isValidationError(caught) && caught.fieldErrors.invitationToken) {
        setFormError(t(caught.fieldErrors.invitationToken));
        return;
      }
      if (isValidationError(caught) && Object.keys(caught.fieldErrors).length > 0) {
        const entries = Object.entries(caught.fieldErrors);
        for (const [path, message] of entries) {
          form.setError(path as FieldPath<FlowValues>, {
            type: 'server',
            message: message === PARENT_EMAIL_SAME_KEY ? 'claim.errors.parentEmailSame' : message,
          });
        }
        setStage(stepOfField(entries[0]?.[0] ?? ''));
        return;
      }
      const { key, params } = errorMessageKey(caught);
      setFormError(t(key, params));
    } finally {
      // A token works once: a refused or successful start needs a new check for the next try.
      setHumanReset((n) => n + 1);
    }
  };

  const restart = () => {
    setTicket(null);
    setStage('consent');
  };

  return (
    <AuthLayout>
      <div className="mb-6 flex flex-col gap-2">
        <Link
          to={paths.login()}
          className="touch-hitbox inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 focus-ring hover:decoration-primary"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t('signup.backToSignIn')}
        </Link>
        <h1 className="mt-3 text-3xl" data-page-heading="" tabIndex={-1}>
          {claim
            ? t('claim.title')
            : invitation
              ? t('invitations.accept.title')
              : t('signup.title')}
        </h1>
        {invitation && !claim && stage !== 'done' ? (
          <>
            <p className="rounded-lg border-l-4 border-l-primary bg-card p-3 text-sm">
              {t('invitations.accept.banner', {
                inviter: text(invitation.inviterName),
                chapter: text(invitation.chapterName),
                type: t(labelKeys.memberType(invitation.memberType)),
              })}
            </p>
            <p className="text-sm text-muted-foreground">{t('invitations.accept.reloadNote')}</p>
          </>
        ) : null}
        {claim && stage !== 'done' ? (
          <p className="text-sm text-muted-foreground">{t('invitations.accept.reloadNote')}</p>
        ) : null}
        {stage !== 'done' ? (
          <p className="text-sm text-muted-foreground">
            {t('auth.forgot.stepOf', { step: stepIndex, total: TOTAL_STEPS })}
          </p>
        ) : null}
      </div>
      <h2 ref={headingRef} tabIndex={-1} className="mb-1 text-xl outline-none">
        {t(
          `${claim ? 'claim' : 'signup'}.stages.${stage}.${stage === 'verify' ? variant('title') : 'title'}`,
        )}
      </h2>
      <p className="mb-6 text-muted-foreground">
        {t(
          claim
            ? `claim.stages.${stage}.${stage === 'verify' ? variant('description') : 'description'}`
            : stage === 'account' && byEmail
              ? `authSupabase.signup.${variant('accountDescription')}`
              : `signup.stages.${stage}.${stage === 'verify' || stage === 'account' ? variant('description') : 'description'}`,
        )}
      </p>

      {stage === 'details' || stage === 'account' || stage === 'consent' ? (
        <Form {...form}>
          <form
            noValidate
            className="flex flex-col gap-6"
            onSubmit={(event) => {
              event.preventDefault();
              if (stage === 'consent') void submit();
              else next();
            }}
          >
            {formError ? (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
            {stage === 'details' && claim ? (
              <ClaimDetailsStep form={form} invitation={claim} />
            ) : null}
            {stage === 'details' && !claim ? (
              <DetailsStep form={form} invitation={invitation} />
            ) : null}
            {stage === 'account' ? <AccountStep form={form} invitation={invitation} /> : null}
            {stage === 'consent' ? (
              <ConsentStep form={form} parentConfirms={parentConfirms} />
            ) : null}
            {stage === 'consent' ? (
              <HumanCheck onToken={setHumanToken} resetSignal={humanReset} />
            ) : null}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              {stage !== 'details' ? (
                <Button type="button" variant="outline" size="lg" onClick={back}>
                  {t('common.actions.back')}
                </Button>
              ) : (
                <span />
              )}
              <Button
                type="submit"
                size="lg"
                disabled={
                  start.isPending || (stage === 'consent' && humanCheckEnabled() && !humanToken)
                }
              >
                {start.isPending ? <Spinner aria-hidden="true" /> : null}
                {stage === 'consent' ? t('signup.createAccount') : t('common.actions.continue')}
              </Button>
            </div>
          </form>
        </Form>
      ) : null}

      {stage === 'verify' && ticket ? (
        <VerifyStep
          ticket={ticket}
          emailLabel={invitation ? invitation.emailHint : ticket.email}
          onReissue={setTicket}
          onRestart={restart}
          onVerified={(verified) => void finish(verified)}
        />
      ) : null}

      {stage === 'done' ? (
        <div className="flex flex-col gap-5">
          {claim && claimParentEmail ? (
            <>
              <SuccessCheck size="md">{t('claim.done.waitingTitle')}</SuccessCheck>
              <p>
                {t('claim.done.waitingBody', {
                  domain: parentEmailDomain(form.getValues('parentEmail')) ?? '…',
                })}
              </p>
            </>
          ) : result?.status === 'active' ? (
            <>
              <SuccessCheck size="md">{t('invitations.accept.readyTitle')}</SuccessCheck>
              <p>{t('invitations.accept.readyBody')}</p>
            </>
          ) : invitation?.kind === 'minor_claim' ? (
            <>
              <SuccessCheck size="md">{t('signup.done.confirmation')}</SuccessCheck>
              <p>{t('signup.done.nextParent')}</p>
            </>
          ) : (
            <>
              <SuccessCheck size="md">{t('signup.done.confirmation')}</SuccessCheck>
              <p>{t('signup.done.next')}</p>
            </>
          )}
          {signedIn ? null : (
            <p className="text-sm text-muted-foreground">
              {result?.username
                ? t('signup.done.username', { username: result.username })
                : t('signup.done.signInWithEmail')}
            </p>
          )}
          <Link
            to={signedIn ? paths.home() : paths.login()}
            className={cn(buttonVariants({ size: 'lg' }), 'w-full')}
          >
            {signedIn ? t('claim.done.openApp') : t('auth.forgot.goToSignIn')}
          </Link>
        </div>
      ) : null}
    </AuthLayout>
  );
}
