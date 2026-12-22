/** Chooses the providers the configuration names. Production never gets a sink. */
import { missingProviderSecrets, type Config } from '../config.ts';
import { allowlistedEmail, allowlistedSms } from './allowlist.ts';
import { resendEmailProvider } from './emailResend.ts';
import { sinkEmailProvider } from './emailSink.ts';
import type { HttpDeps } from './http.ts';
import { sinkSmsProvider } from './smsSink.ts';
import { twilioSmsProvider } from './smsTwilio.ts';
import type { EmailProvider, SinkStore, SmsProvider } from './types.ts';

export interface ProviderDeps extends HttpDeps {
  /** Needed for a sink, and in staging for the messages the allow list keeps back. */
  sinkStore?: SinkStore;
}

export interface Providers {
  email: EmailProvider;
  sms: SmsProvider;
}

export function createProviders(config: Config, deps: ProviderDeps): Providers {
  const production = config.DM_ENV === 'production';
  if (production && (config.EMAIL_PROVIDER === 'sink' || config.SMS_PROVIDER === 'sink')) {
    throw new Error('a sink provider is refused in production');
  }
  if (production && config.STAGING_MAIL_ALLOWLIST.length > 0) {
    throw new Error('STAGING_MAIL_ALLOWLIST is refused in production');
  }
  const missing = missingProviderSecrets(config);
  if (missing.length > 0) throw new Error(`missing configuration: ${missing.join(', ')}`);

  const store = (): SinkStore => {
    if (!deps.sinkStore) throw new Error('missing configuration: sink store');
    return deps.sinkStore;
  };

  let email: EmailProvider;
  if (config.EMAIL_PROVIDER === 'sink') email = sinkEmailProvider(store());
  else {
    const real = resendEmailProvider(
      { apiKey: config.RESEND_API_KEY as string, from: config.EMAIL_FROM },
      deps,
    );
    email =
      config.DM_ENV === 'staging'
        ? allowlistedEmail(config.STAGING_MAIL_ALLOWLIST, real, sinkEmailProvider(store()))
        : real;
  }

  let sms: SmsProvider;
  if (config.SMS_PROVIDER === 'sink') sms = sinkSmsProvider(store());
  else {
    const real = twilioSmsProvider(
      {
        accountSid: config.TWILIO_ACCOUNT_SID as string,
        authToken: config.TWILIO_AUTH_TOKEN as string,
        from: config.TWILIO_FROM as string,
      },
      deps,
    );
    sms =
      config.DM_ENV === 'staging'
        ? allowlistedSms(config.STAGING_MAIL_ALLOWLIST, real, sinkSmsProvider(store()))
        : real;
  }
  return { email, sms };
}
