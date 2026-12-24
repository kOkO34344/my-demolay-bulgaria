/**
 * The environment of the functions. An unknown or missing `DM_ENV` is treated as production, and
 * production refuses sinks, a sink token, a staging allow list and missing secrets.
 */
import { z } from 'zod';

const DEFAULT_FROM = 'My DeMolay Bulgaria <no-reply@example.org>';

const text = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined),
  z.string().optional(),
);

const count = (fallback: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : undefined),
    z.number().int().min(0).default(fallback),
  );

const choice = <const T extends readonly [string, ...string[]]>(values: T, fallback: T[number]) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback),
    z.enum(values),
  );

const list = text.transform((value) =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

const origins = list.pipe(
  z
    .array(
      z.string().refine((value) => {
        try {
          return new URL(value).origin === value && /^https?:/.test(value);
        } catch {
          return false;
        }
      }, 'must be an absolute origin such as https://app.example.org'),
    )
    .min(1),
);

const schema = z.object({
  DM_ENV: z.preprocess(
    (value) => (value === 'local' || value === 'staging' ? value : 'production'),
    z.enum(['local', 'staging', 'production']),
  ),
  EMAIL_PROVIDER: choice(['sink', 'resend', 'gmail'], 'sink'),
  /** `none`: no SMS provider (email code only, the phone_verification switch is off); it never sends. */
  SMS_PROVIDER: choice(['sink', 'twilio', 'none'], 'sink'),
  EMAIL_FROM: text,
  EMAIL_FROM_NAME: text,
  APP_ORIGINS: origins,
  STAGING_MAIL_ALLOWLIST: list,
  EMAIL_DAILY_MAX: count(90),
  EMAIL_SYSTEM_RESERVE: count(40),
  /**
   * The slice of EMAIL_DAILY_MAX anonymous sign-up may use per day. Sign-up is also held below
   * EMAIL_DAILY_MAX - EMAIL_SYSTEM_RESERVE, so recovery and invitations always keep the reserve.
   */
  EMAIL_SIGNUP_DAILY_MAX: count(60),
  /** Sign-up `start` calls per client address and day. */
  SIGNUP_IP_DAILY_MAX: count(20),
  SMS_DAILY_MAX_SIGNUP: count(20),
  SMS_DAILY_MAX_ACCOUNT: count(20),
  SMS_IP_DAILY_MAX: count(5),
  SMS_ALERT_PERCENT: count(80),
  SMS_PER_NUMBER_PER_HOUR: count(3),
  SMS_ENABLED: choice(['true', 'false'], 'true').transform((value) => value === 'true'),
  SMS_CODE_MINUTES: count(30),
  OUTBOX_BATCH: count(20),
  ALERT_EMAIL_TO: list,
  AUDIT_CHECKPOINT_EMAIL_TO: list,
  CODE_HMAC_PEPPER: text,
  CRON_SECRET: text,
  SCHEDULER_KEY: text,
  SINK_VIEW_TOKEN: text,
  /** Cloudflare Turnstile secret (the human check of sign-up); see _shared/core/turnstile.ts for the modes. */
  TURNSTILE_SECRET_KEY: text,
  /** The owner's explicit choice to run production without the check (only read while no secret is set). */
  TURNSTILE_DISABLED: choice(['true', 'false'], 'false').transform((value) => value === 'true'),
  SEND_EMAIL_HOOK_SECRET: text,
  SEND_SMS_HOOK_SECRET: text,
  RESEND_API_KEY: text,
  /** The sender and login of the Gmail provider; never an address in code. */
  GMAIL_USER: text.refine(
    (value) =>
      value === undefined ||
      /^[^\s<>"',;:()[\]\\]+@[^\s<>"',;:()[\]\\]+\.[^\s<>"',;:()[\]\\]+$/.test(value),
    'must be one email address',
  ),
  /** Google shows the app password in groups of four; the spaces are dropped. */
  GMAIL_APP_PASSWORD: text.transform((value) => value?.replace(/\s+/g, '') || undefined),
  TWILIO_ACCOUNT_SID: text,
  TWILIO_AUTH_TOKEN: text,
  TWILIO_FROM: text,
  /**
   * The card payment provider (M2f.5): `disabled` (default, until the Foundation's Stripe account exists), `sink` (local
   * stacks and tests: a local page and webhooks signed with the test secret; refused in production) or `stripe`.
   */
  PAYMENTS_PROVIDER: choice(['disabled', 'sink', 'stripe'], 'disabled'),
  /** Stripe's secret API key (`sk_test_…` or, in production only, `sk_live_…`). */
  STRIPE_SECRET_KEY: text,
  /** The signing secret of the Stripe webhook endpoint (`whsec_…`); the sink signs its events with it too. */
  STRIPE_WEBHOOK_SECRET: text,
});

export type Config = z.output<typeof schema> & {
  EMAIL_FROM: string;
  /** The first origin: the base of every link in an email. */
  appBaseUrl: string;
};

/** Throws an error that names the variables at fault, never their values. */
export function parseConfig(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`invalid configuration: ${names.join(', ')}`);
  }
  const data = result.data;
  if (data.EMAIL_SYSTEM_RESERVE >= data.EMAIL_DAILY_MAX) {
    throw new Error('invalid configuration: EMAIL_SYSTEM_RESERVE');
  }
  return {
    ...data,
    EMAIL_FROM: data.EMAIL_FROM ?? DEFAULT_FROM,
    appBaseUrl: data.APP_ORIGINS[0] as string,
  };
}

/** The variables the chosen real providers need and that are not set. */
export function missingProviderSecrets(config: Config): string[] {
  const needed: (keyof Config)[] = [];
  if (config.EMAIL_PROVIDER === 'resend') needed.push('RESEND_API_KEY');
  if (config.EMAIL_PROVIDER === 'gmail') needed.push('GMAIL_USER', 'GMAIL_APP_PASSWORD');
  if (config.SMS_PROVIDER === 'twilio') {
    needed.push('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM');
  }
  return needed.filter((name) => !config[name]);
}

/**
 * The variables the chosen payments provider needs and that are not set. Kept apart from
 * `missingProviderSecrets`, so a payments mistake never stops email or SMS.
 */
export function missingPaymentSecrets(config: Config): string[] {
  const needed: (keyof Config)[] = [];
  if (config.PAYMENTS_PROVIDER === 'stripe')
    needed.push('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET');
  if (config.PAYMENTS_PROVIDER === 'sink') needed.push('STRIPE_WEBHOOK_SECRET');
  return needed.filter((name) => !config[name]);
}

export function assertProductionSafe(config: Config): void {
  if (config.DM_ENV !== 'production') return;
  const problems: string[] = [];
  if (config.EMAIL_PROVIDER === 'sink') problems.push('EMAIL_PROVIDER is a sink');
  if (config.SMS_PROVIDER === 'sink') problems.push('SMS_PROVIDER is a sink');
  if (config.SINK_VIEW_TOKEN) problems.push('SINK_VIEW_TOKEN is set');
  if (config.STAGING_MAIL_ALLOWLIST.length > 0) problems.push('STAGING_MAIL_ALLOWLIST is set');
  // A disabled payments provider is not a problem: the Stripe account comes later (M2f.5).
  if (config.PAYMENTS_PROVIDER === 'sink') problems.push('PAYMENTS_PROVIDER is a sink');
  const required = [
    'CODE_HMAC_PEPPER',
    'CRON_SECRET',
    'SCHEDULER_KEY',
    'SEND_EMAIL_HOOK_SECRET',
    'SEND_SMS_HOOK_SECRET',
  ] as const;
  const missing = [
    ...required.filter((n) => !config[n]),
    ...missingProviderSecrets(config),
    ...(config.PAYMENTS_PROVIDER === 'stripe' ? missingPaymentSecrets(config) : []),
  ];
  for (const name of missing) {
    problems.push(`${name} is missing`);
  }
  if (problems.length > 0)
    throw new Error(`unsafe production configuration: ${problems.join('; ')}`);
}
