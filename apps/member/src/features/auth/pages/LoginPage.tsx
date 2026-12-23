import { zodResolver } from '@hookform/resolvers/zod';
import { CircleAlertIcon, InfoIcon, LockKeyholeIcon } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';

import {
  createLoginSchema,
  personaLabelKey,
  useAuth,
  useLoginIdentifierKind,
  type DemoCredential,
  type LoginFormValues,
} from '@/auth';
import { CheckboxField, PasswordField, TextField } from '@/components/common/FormFields';
import { useDocumentTitleOverride } from '@/components/common/useDocumentTitleOverride';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Spinner } from '@/components/ui/spinner';
import { errorMessageKey, isForbidden, isRateLimited, UnauthorizedError } from '@/data/errors';
import { useLocalized } from '@/i18n/public';
import { paths } from '@/lib/routes';

import { AuthLayout } from '../components/AuthLayout';

/**
 * The demo cards (and the fictional credentials behind them) load on demand and are compiled out of
 * production builds, where demo mode is off unless VITE_DEMO_MODE=true.
 */
const DEMO_BUILD =
  import.meta.env.VITE_DEMO_MODE === 'true' ||
  (import.meta.env.VITE_DEMO_MODE !== 'false' && import.meta.env.DEV);
const DemoAccessPanel = DEMO_BUILD
  ? lazy(() =>
      import('../components/DemoAccessPanel').then((m) => ({ default: m.DemoAccessPanel })),
    )
  : null;

/** Wall-clock time for the lockout countdown (kept outside render code). */
function currentTime(): number {
  return Date.now();
}

type LoginFailure =
  | {
      kind: 'message';
      key: string;
      params: Record<string, string | number>;
      /** A second line under the typed message (a pending account: "waiting for approval"). */
      extraKey?: string;
    }
  | { kind: 'lockout'; until: number };

/**
 * Sign-in (spec §1 + demo authentication). Production-like by default: username, password with
 * show/hide, "Remember me" (keeps the session after the browser closes; visual only on the mock
 * backend), forgot password, loading state, generic invalid-credentials alert and a lockout countdown after repeated
 * failures. "Demo access" (closed by default) fills in one of the five fictional accounts.
 * On success the public-route guard redirects to the validated `?redirect=` target or Home.
 */
export default function LoginPage() {
  const { t } = useTranslation();
  const { text } = useLocalized();
  const { login, isDemoMode } = useAuth();
  const [searchParams] = useSearchParams();
  const identifierKind = useLoginIdentifierKind();
  const isEmail = identifierKind === 'email';
  const loginSchema = useMemo(() => createLoginSchema(identifierKind), [identifierKind]);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<LoginFailure | null>(null);
  const [now, setNow] = useState(0);
  const [filledRole, setFilledRole] = useState<string | null>(null);

  useDocumentTitleOverride(t('auth.login.title'));

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: '', password: '', remember: false },
    mode: 'onSubmit',
    reValidateMode: 'onChange',
  });

  const lockedUntil = failure?.kind === 'lockout' ? failure.until : null;
  const secondsLeft = lockedUntil ? Math.max(0, Math.ceil((lockedUntil - now) / 1000)) : 0;
  const isLocked = secondsLeft > 0;

  useEffect(() => {
    if (!lockedUntil) return;
    const timer = window.setInterval(() => setNow(currentTime()), 1000);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const onSubmit = async (values: LoginFormValues) => {
    setFailure(null);
    try {
      const session = await login(values);
      toast.success(t('auth.login.welcome', { name: text(session.member.firstName) }));
    } catch (error) {
      if (isRateLimited(error)) {
        const started = currentTime();
        setNow(started);
        setFailure({ kind: 'lockout', until: started + error.retryAfterSeconds * 1000 });
      } else {
        const { key, params } = errorMessageKey(error);
        const pending = isForbidden(error) && error.reason === 'account_pending';
        // Database builds sign in by email, so the refusal must not speak of a username.
        const wrongEmailOrPassword =
          isEmail && error instanceof UnauthorizedError && error.reason === 'invalid_credentials';
        setFailure({
          kind: 'message',
          key: wrongEmailOrPassword ? 'authSupabase.errors.invalidCredentials' : key,
          params,
          ...(pending ? { extraKey: 'authSupabase.login.awaitingApproval' } : {}),
        });
      }
      form.setValue('password', '');
      form.setFocus('password');
    }
  };

  const fillDemoAccount = (credential: DemoCredential) => {
    form.clearErrors();
    setFailure(null);
    form.setValue('username', credential.username, { shouldDirty: true });
    form.setValue('password', credential.password, { shouldDirty: true });
    setFilledRole(t(personaLabelKey(credential.persona)));
    submitRef.current?.focus();
  };

  const isSubmitting = form.formState.isSubmitting;
  const redirect = searchParams.get('redirect');
  const sessionEnded = searchParams.get('reason') === 'session_ended';
  const sessionEndedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The page opens by itself here, and a live region that arrives with its text is often not
    // announced: moving focus to the notice makes a screen reader say why (WCAG 4.1.3).
    if (sessionEnded) sessionEndedRef.current?.focus();
  }, [sessionEnded]);

  return (
    <AuthLayout>
      <div className="mb-7 flex flex-col gap-2">
        <h1 className="text-3xl" data-page-heading="" tabIndex={-1}>
          {t('auth.login.title')}
        </h1>
        <p className="text-muted-foreground">
          {redirect
            ? t('auth.login.subtitleRedirect')
            : isEmail
              ? t('authSupabase.login.subtitle')
              : t('auth.login.subtitle')}
        </p>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="flex flex-col gap-5">
          {sessionEnded ? (
            <Alert ref={sessionEndedRef} role="status" tabIndex={-1} className="focus-ring">
              <InfoIcon aria-hidden="true" />
              <AlertTitle>{t('authSupabase.login.sessionEndedTitle')}</AlertTitle>
              <AlertDescription>{t('authSupabase.login.sessionEnded')}</AlertDescription>
            </Alert>
          ) : null}
          {failure?.kind === 'message' ? (
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{t('auth.login.failedTitle')}</AlertTitle>
              <AlertDescription>
                {t(failure.key, failure.params)}
                {failure.extraKey ? (
                  <span className="mt-1 block">{t(failure.extraKey)}</span>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          {isLocked ? (
            <Alert variant="destructive" role="alert">
              <LockKeyholeIcon aria-hidden="true" />
              <AlertTitle>{t('auth.login.lockedTitle')}</AlertTitle>
              <AlertDescription>
                {t('common.errors.rateLimited', { count: secondsLeft })}
              </AlertDescription>
            </Alert>
          ) : null}

          <TextField
            control={form.control}
            name="username"
            label={isEmail ? t('authSupabase.email.label') : t('common.labels.username')}
            description={isEmail ? t('authSupabase.email.help') : undefined}
            required
            inputProps={{
              type: isEmail ? 'email' : 'text',
              autoComplete: 'username',
              autoCapitalize: 'none',
              autoCorrect: 'off',
              spellCheck: false,
              inputMode: isEmail ? 'email' : 'text',
            }}
          />
          <PasswordField
            control={form.control}
            name="password"
            label={t('common.labels.password')}
            required
            autoComplete="current-password"
          />

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <CheckboxField
              control={form.control}
              name="remember"
              label={t('auth.login.rememberMe')}
            />
            <Link
              to={paths.forgotPassword()}
              className="touch-hitbox rounded-sm text-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 focus-ring hover:decoration-primary"
            >
              {t('auth.login.forgotPassword')}
            </Link>
          </div>

          <Button
            ref={submitRef}
            type="submit"
            size="lg"
            className="mt-1 w-full"
            disabled={isSubmitting || isLocked}
          >
            {isSubmitting ? <Spinner aria-hidden="true" /> : null}
            {isSubmitting ? t('auth.login.submitting') : t('common.actions.signIn')}
          </Button>

          <p role="status" aria-live="polite" className="sr-only">
            {filledRole ? t('auth.demo.filled', { role: filledRole }) : ''}
          </p>
        </form>
      </Form>

      <p className="mt-6 text-sm text-muted-foreground">
        {t('signup.prompt')}{' '}
        <Link
          to={paths.signup()}
          className="touch-hitbox rounded-sm font-medium text-primary underline decoration-primary/40 underline-offset-4 focus-ring hover:decoration-primary"
        >
          {t('signup.promptLink')}
        </Link>
      </p>

      {DemoAccessPanel && (
        <Suspense fallback={null}>
          <DemoAccessPanel enabled={isDemoMode} onSelect={fillDemoAccount} />
        </Suspense>
      )}
    </AuthLayout>
  );
}
