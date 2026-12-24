import { describe, expect, it } from 'vitest';

import { assertProductionSafe, missingPaymentSecrets, parseConfig } from './config.ts';

const base = { APP_ORIGINS: 'https://app.example.org, http://localhost:5173' };

const production = {
  ...base,
  DM_ENV: 'production',
  EMAIL_PROVIDER: 'resend',
  SMS_PROVIDER: 'twilio',
  EMAIL_FROM: 'x <no-reply@example.org>',
  RESEND_API_KEY: 'fake',
  TWILIO_ACCOUNT_SID: 'fake',
  TWILIO_AUTH_TOKEN: 'fake',
  TWILIO_FROM: 'fake',
  CODE_HMAC_PEPPER: 'fake',
  CRON_SECRET: 'fake',
  SCHEDULER_KEY: 'fake',
  SEND_EMAIL_HOOK_SECRET: 'fake',
  SEND_SMS_HOOK_SECRET: 'fake',
};

describe('parseConfig', () => {
  it('has the documented defaults', () => {
    const config = parseConfig({ ...base, DM_ENV: 'local' });
    expect(config).toMatchObject({
      DM_ENV: 'local',
      EMAIL_PROVIDER: 'sink',
      SMS_PROVIDER: 'sink',
      EMAIL_DAILY_MAX: 90,
      EMAIL_SYSTEM_RESERVE: 40,
      SMS_DAILY_MAX_SIGNUP: 20,
      SMS_DAILY_MAX_ACCOUNT: 20,
      SMS_IP_DAILY_MAX: 5,
      SMS_ALERT_PERCENT: 80,
      SMS_PER_NUMBER_PER_HOUR: 3,
      SMS_ENABLED: true,
      SMS_CODE_MINUTES: 30,
      OUTBOX_BATCH: 20,
      STAGING_MAIL_ALLOWLIST: [],
      PAYMENTS_PROVIDER: 'disabled',
      appBaseUrl: 'https://app.example.org',
    });
    expect(config.EMAIL_SYSTEM_RESERVE).toBeLessThan(config.EMAIL_DAILY_MAX);
  });

  it('reads lists, numbers and the kill switch', () => {
    const config = parseConfig({
      ...base,
      DM_ENV: 'staging',
      SMS_ENABLED: 'false',
      EMAIL_DAILY_MAX: '50',
      STAGING_MAIL_ALLOWLIST: ' a@example.org ,, +359 000 000 900 ',
    });
    expect(config.SMS_ENABLED).toBe(false);
    expect(config.EMAIL_DAILY_MAX).toBe(50);
    expect(config.STAGING_MAIL_ALLOWLIST).toEqual(['a@example.org', '+359 000 000 900']);
  });

  it('treats an unknown or missing environment as production', () => {
    for (const DM_ENV of [undefined, '', 'prod', 'LOCAL']) {
      expect(parseConfig({ ...base, DM_ENV }).DM_ENV).toBe('production');
    }
  });

  it.each([
    ['APP_ORIGINS', { APP_ORIGINS: undefined }],
    ['APP_ORIGINS', { APP_ORIGINS: 'https://app.example.org/path' }],
    ['APP_ORIGINS', { APP_ORIGINS: 'ftp://app.example.org' }],
    ['EMAIL_PROVIDER', { EMAIL_PROVIDER: 'smtp' }],
    ['SMS_DAILY_MAX_SIGNUP', { SMS_DAILY_MAX_SIGNUP: '-1' }],
    ['EMAIL_SYSTEM_RESERVE', { EMAIL_SYSTEM_RESERVE: '90' }],
    ['PAYMENTS_PROVIDER', { PAYMENTS_PROVIDER: 'paypal' }],
  ])('names %s when it is wrong', (name, override) => {
    expect(() => parseConfig({ ...base, DM_ENV: 'local', ...override })).toThrow(name);
  });
});

describe('assertProductionSafe', () => {
  const check = (env: Record<string, string | undefined>) => () =>
    assertProductionSafe(parseConfig(env));

  it('accepts a complete production configuration and anything outside production', () => {
    expect(check(production)).not.toThrow();
    expect(check({ ...base, DM_ENV: 'local' })).not.toThrow();
    expect(check({ ...base, DM_ENV: 'staging', SINK_VIEW_TOKEN: 't' })).not.toThrow();
  });

  it('accepts production without an SMS provider (email code only), but not without the hook secret', () => {
    const emailOnly = { ...production, SMS_PROVIDER: 'none', TWILIO_ACCOUNT_SID: undefined };
    expect(check(emailOnly)).not.toThrow();
    expect(check({ ...emailOnly, SEND_SMS_HOOK_SECRET: undefined })).toThrow(
      'unsafe production configuration',
    );
  });

  it.each([
    ['a sink email provider', { EMAIL_PROVIDER: 'sink' }],
    ['a sink SMS provider', { SMS_PROVIDER: 'sink' }],
    ['a sink token', { SINK_VIEW_TOKEN: 't' }],
    ['a staging allow list', { STAGING_MAIL_ALLOWLIST: 'a@example.org' }],
    ['no pepper', { CODE_HMAC_PEPPER: undefined }],
    ['no scheduler key', { SCHEDULER_KEY: '' }],
    ['no hook secret', { SEND_SMS_HOOK_SECRET: undefined }],
    ['no provider key', { RESEND_API_KEY: undefined }],
    ['an unknown environment with sinks', { DM_ENV: 'qa', EMAIL_PROVIDER: 'sink' }],
  ])('refuses %s', (_, override) => {
    expect(check({ ...production, ...override })).toThrow('unsafe production configuration');
  });

  it('accepts production with payments disabled, the default, and with a complete Stripe configuration', () => {
    expect(check({ ...production, PAYMENTS_PROVIDER: 'disabled' })).not.toThrow();
    expect(
      check({
        ...production,
        PAYMENTS_PROVIDER: 'stripe',
        STRIPE_SECRET_KEY: 'fake',
        STRIPE_WEBHOOK_SECRET: 'fake',
      }),
    ).not.toThrow();
  });

  it.each([
    ['a sink payments provider', { PAYMENTS_PROVIDER: 'sink', STRIPE_WEBHOOK_SECRET: 'fake' }],
    ['Stripe without its key', { PAYMENTS_PROVIDER: 'stripe', STRIPE_WEBHOOK_SECRET: 'fake' }],
    ['Stripe without its webhook secret', { PAYMENTS_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'k' }],
  ])('refuses %s', (_, override) => {
    expect(check({ ...production, ...override })).toThrow('unsafe production configuration');
  });

  it('names the missing payment secrets, and none while payments are disabled', () => {
    const local = { ...base, DM_ENV: 'local' };
    expect(missingPaymentSecrets(parseConfig(local))).toEqual([]);
    expect(missingPaymentSecrets(parseConfig({ ...local, PAYMENTS_PROVIDER: 'sink' }))).toEqual([
      'STRIPE_WEBHOOK_SECRET',
    ]);
    expect(missingPaymentSecrets(parseConfig({ ...local, PAYMENTS_PROVIDER: 'stripe' }))).toEqual([
      'STRIPE_SECRET_KEY',
      'STRIPE_WEBHOOK_SECRET',
    ]);
  });

  it('never repeats a value in its message', () => {
    expect(check({ ...production, SINK_VIEW_TOKEN: 'very-secret-value' })).not.toThrow(
      /very-secret-value/,
    );
  });
});
