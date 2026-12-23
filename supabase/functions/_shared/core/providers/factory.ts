/** Chooses the providers the configuration names. Production never gets a sink. */
import { missingProviderSecrets, type Config } from '../config.ts';
import { allowlistedEmail, allowlistedSms } from './allowlist.ts';
import { gmailEmailProvider } from './emailGmail.ts';
import { resendEmailProvider } from './emailResend.ts';
import { sinkEmailProvider } from './emailSink.ts';
import type { HttpDeps } from './http.ts';
import type { SmtpConnect } from './smtp.ts';
import { noSmsProvider } from './smsNone.ts';
import { sinkSmsProvider } from './smsSink.ts';
import { twilioSmsProvider } from './smsTwilio.ts';
import type { Logger } from '../log.ts';
import type { EmailProvider, SinkStore, SmsProvider } from './types.ts';

export interface ProviderDeps extends HttpDeps {
  /** Needed for a sink, and in staging for the messages the allow list keeps back. */
  sinkStore?: SinkStore;
  /** Needed for `EMAIL_PROVIDER=gmail`: opens the TLS connection; the functions pass their own. */
  smtpConnect?: SmtpConnect;
  log?: Logger;
}

/** The sender's display name: `EMAIL_FROM_NAME`, else the name part of `EMAIL_FROM`. */
function senderName(config: Config): string | undefined {
  if (config.EMAIL_FROM_NAME) return config.EMAIL_FROM_NAME;
  return /^\s*"?([^"<]*?)"?\s*</.exec(config.EMAIL_FROM)?.[1]?.trim() || undefined;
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
    let real: EmailProvider;
    if (config.EMAIL_PROVIDER === 'gmail') {
      if (!deps.smtpConnect) throw new Error('missing configuration: smtp connection');
      const fromName = senderName(config);
      const { log } = deps;
      real = gmailEmailProvider(
        {
          user: config.GMAIL_USER as string,
          appPassword: config.GMAIL_APP_PASSWORD as string,
          ...(fromName && { fromName }),
        },
        {
          connect: deps.smtpConnect,
          ...(deps.timeoutMs !== undefined && { timeoutMs: deps.timeoutMs }),
          ...(log && { log: (level, event, fields) => log[level](event, fields) }),
        },
      );
    } else {
      real = resendEmailProvider(
        { apiKey: config.RESEND_API_KEY as string, from: config.EMAIL_FROM },
        deps,
      );
    }
    email =
      config.DM_ENV === 'staging'
        ? allowlistedEmail(config.STAGING_MAIL_ALLOWLIST, real, sinkEmailProvider(store()))
        : real;
  }

  let sms: SmsProvider;
  if (config.SMS_PROVIDER === 'sink') sms = sinkSmsProvider(store());
  else if (config.SMS_PROVIDER === 'none') sms = noSmsProvider();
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
