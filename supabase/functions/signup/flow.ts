/**
 * `POST signup` (anonymous): start, resend and verify. SQL decides and validates everything; this
 * function makes the codes, sends them, and creates the GoTrue user once both codes are right.
 *
 * A counter or a kill switch that refuses sends nothing and leaves the draft: `resend` makes new codes
 * and takes the counters again. A code is never logged or passed to the database, only its hash.
 */
import {
  signupRequestSchema,
  type SignupFunctionInput,
  type SignupRequest,
  type SignupResendResponse,
  type SignupStartResponse,
  type SignupVerifyResponse,
} from '../../contracts/functions.ts';
import type { Config } from '../_shared/core/config.ts';
import { EdgeError, fromPostgrestError, type PostgrestLike } from '../_shared/core/errors.ts';
import { randomDigits } from '../_shared/core/hmac.ts';
import { normalizeLanguage, type Language } from '../_shared/core/locale.ts';
import type { Logger } from '../_shared/core/log.ts';
import type { Providers } from '../_shared/core/providers/factory.ts';
import { wrapEmail } from '../_shared/core/render.ts';
import {
  emailCodeHash,
  normalizeEmail,
  normalizePhone,
  phoneCodeHash,
  toBytea,
} from '../_shared/core/signupCodes.ts';
import {
  callRpc,
  counterPhone,
  takeCounter,
  type RpcClient,
} from '../_shared/core/signupCounters.ts';
import { renderSystem } from '../_shared/core/templates.ts';
import { verifyHuman, type Fetch } from '../_shared/core/turnstile.ts';
import { clientIp } from '../_shared/deno/clients.ts';
import { allowedOrigins, loadConfig, type Env } from '../_shared/deno/env.ts';
import { handle } from '../_shared/deno/serve.ts';

const IP_CALLS_PER_HOUR = 30;

/** What this function needs of the service-role client. */
export interface SignupService extends RpcClient {
  from(table: 'signup_drafts'): {
    select(columns: string): {
      eq(
        column: 'id',
        value: string,
      ): {
        maybeSingle(): PromiseLike<{ data: unknown; error: PostgrestLike | null }>;
      };
    };
  };
  auth: {
    admin: {
      createUser(attributes: {
        id: string;
        email: string;
        /** Left out while no phone code is asked for: the number lives in the member's private row only. */
        phone?: string;
        password_hash: string;
        email_confirm: boolean;
        phone_confirm?: boolean;
        app_metadata: Record<string, unknown>;
      }): PromiseLike<{
        data: { user: { id: string } | null };
        error: { code?: string | undefined } | null;
      }>;
      getUserById(id: string): PromiseLike<{
        data: { user: { app_metadata?: Record<string, unknown> | undefined } | null };
        error: { code?: string | undefined; status?: number | undefined } | null;
      }>;
      deleteUser(id: string): PromiseLike<{ error: unknown }>;
    };
  };
}

export interface SignupDeps {
  service: () => SignupService;
  providers: (config: Config) => Providers;
  now?: () => number;
  write?: (line: string) => void;
  /** Reaches Cloudflare's siteverify (tests stub it). */
  fetch?: Fetch;
}

interface Draft {
  email: string;
  phone: string;
  password_hash: string;
  language: string;
}

/** What one request works with. */
interface Run {
  config: Config;
  pepper: string;
  service: SignupService;
  providers: Providers;
  ip: string | null;
  log: Logger;
  now: () => number;
}

interface Codes {
  email: string;
  phone: string;
}

const newCodes = (): Codes => ({ email: randomDigits(6), phone: randomDigits(6) });

async function hashes(pepper: string, address: { email: string; phone: string }, codes: Codes) {
  return {
    p_email_code_hash: toBytea(await emailCodeHash(pepper, address.email, codes.email)),
    p_phone_code_hash: toBytea(await phoneCodeHash(pepper, address.phone, codes.phone)),
  };
}

async function readDraft(run: Run, signupId: string): Promise<Draft | null> {
  const { data, error } = await run.service
    .from('signup_drafts')
    .select('email, phone, password_hash, language')
    .eq('id', signupId)
    .maybeSingle();
  if (error) throw fromPostgrestError(error);
  return data as Draft | null;
}

/**
 * Whether this signup confirms the phone with a texted code. SQL owns the switch
 * (`internal.settings` row `phone_verification`, DECISIONS 2026-12-23); the function only asks.
 */
async function phoneCodeWanted(run: Run): Promise<boolean> {
  return (await callRpc(run.service, 'service_phone_verification', {})) === true;
}

/**
 * All counters first, then the messages: a refusal sends nothing. With `sms` false only the email
 * code goes out and no SMS counter or kill switch is touched.
 */
async function sendCodes(
  run: Run,
  to: { email: string; phone: string },
  codes: Codes,
  language: Language,
  signupId: string,
  expiresAt: string,
  sms: boolean,
): Promise<void> {
  const { config, service, pepper, ip, now } = run;
  if (sms && !config.SMS_ENABLED) throw new EdgeError('edgeErrors.errors.smsBudget', 429);
  const take = (request: Parameters<typeof takeCounter>[2]) =>
    takeCounter(service, pepper, request, now);
  if (sms) {
    // The narrow limits first, so one number or address cannot use up the shared budgets.
    await take({
      kind: 'sms_number',
      subject: counterPhone(to.phone),
      max: config.SMS_PER_NUMBER_PER_HOUR,
      unit: 'hour',
    });
    if (ip) {
      await take({ kind: 'sms_ip_day', subject: ip, max: config.SMS_IP_DAILY_MAX, unit: 'day' });
    }
    await take({
      kind: 'sms_day_signup',
      subject: 'all',
      max: config.SMS_DAILY_MAX_SIGNUP,
      unit: 'day',
      key: 'edgeErrors.errors.smsBudget',
    });
  }
  // Anonymous sign-up has its own slice of the day, and the shared total only up to EMAIL_DAILY_MAX minus the system
  // reserve: recovery and invitations, which count against the whole EMAIL_DAILY_MAX, always keep the reserve.
  const open = config.EMAIL_DAILY_MAX - config.EMAIL_SYSTEM_RESERVE;
  await take({
    kind: 'email_day_signup',
    subject: 'all',
    max: Math.min(config.EMAIL_SIGNUP_DAILY_MAX, open),
    unit: 'day',
  });
  await take({ kind: 'email_day_total', subject: 'all', max: open, unit: 'day' });

  const minutes = config.SMS_CODE_MINUTES;
  const template = renderSystem('signup.code', language, { minutes });
  const mail = wrapEmail({
    lang: language,
    subject: template.subject,
    preheader: template.preheader,
    paragraphs: [template.intro, template.expires, template.ignore],
    code: { label: template.codeLabel, value: codes.email },
    footer: [template.footer],
  });
  // The expiry moves with every send, so a new code never reuses a key.
  const key = `${signupId}:${Date.parse(expiresAt)}`;
  const sentMail = await run.providers.email.send({
    to: to.email,
    ...mail,
    idempotencyKey: `signup:${key}`,
  });
  if (!sentMail.ok) {
    run.log.warn('email_failed', { reason: sentMail.error.code });
    throw new EdgeError('edgeErrors.errors.deliveryFailed', 503);
  }
  if (!sms) return;
  const sentSms = await run.providers.sms.send({
    to: to.phone,
    text: renderSystem('signup.sms', language, { code: codes.phone, minutes }).text,
    idempotencyKey: `signup-sms:${key}`,
  });
  if (!sentSms.ok) {
    run.log.warn('sms_failed', { reason: sentSms.error.code });
    throw new EdgeError('edgeErrors.errors.deliveryFailed', 503);
  }
}

export function requestLanguage(input: SignupFunctionInput, req: Request): Language {
  if (input.language) return input.language;
  const first = req.headers.get('accept-language')?.split(/[,;-]/)[0];
  return normalizeLanguage(first);
}

export async function start(
  run: Run,
  input: SignupFunctionInput,
  language: Language,
): Promise<SignupStartResponse> {
  // One signup start per client address and day, whoever the person is (the counter holds only a keyed hash).
  if (run.ip) {
    await takeCounter(
      run.service,
      run.pepper,
      {
        kind: 'signup_ip_day',
        subject: run.ip,
        max: run.config.SIGNUP_IP_DAILY_MAX,
        unit: 'day',
      },
      run.now,
    );
  }
  const token = input.invitationToken?.trim() ? input.invitationToken : null;
  // With an invitation SQL stores the invitation's address, whatever the form says. An invalid token
  // answers null; SQL then refuses the call itself.
  const invited = token
    ? ((await callRpc(run.service, 'service_invitation_email', { p_token: token })) as
        string | null)
    : null;
  const to = {
    email: invited ?? normalizeEmail(input.email),
    phone: normalizePhone(input.phone),
  };
  const codes = newCodes();
  // `input` goes as it is: a rebuilt key list would drop what a later contract adds.
  const started = (await callRpc(run.service, 'signup_start', {
    p: input,
    p_ip: run.ip,
    ...(await hashes(run.pepper, to, codes)),
  })) as SignupStartResponse;
  const sms = await phoneCodeWanted(run);
  await sendCodes(run, to, codes, language, started.signupId, started.expiresAt, sms);
  return { signupId: started.signupId, expiresAt: started.expiresAt, phoneCode: sms };
}

export async function resend(run: Run, signupId: string): Promise<SignupResendResponse> {
  const draft = await readDraft(run, signupId);
  // Without a draft the hashes are never compared: SQL answers that the signup expired.
  const to = { email: draft?.email ?? '', phone: draft?.phone ?? '' };
  const codes = newCodes();
  const answer = (await callRpc(run.service, 'signup_resend', {
    p_signup_id: signupId,
    ...(await hashes(run.pepper, to, codes)),
  })) as SignupResendResponse;
  const sms = await phoneCodeWanted(run);
  await sendCodes(
    run,
    to,
    codes,
    normalizeLanguage(draft?.language),
    signupId,
    answer.expiresAt,
    sms,
  );
  return { expiresAt: answer.expiresAt, phoneCode: sms };
}

/** Removes a user this request made. A failure is left to the daily `auth-orphans` job. */
async function deleteUser(run: Run, userId: string): Promise<void> {
  try {
    const { error } = await run.service.auth.admin.deleteUser(userId);
    if (error) run.log.error('orphan_user_left');
  } catch {
    run.log.error('orphan_user_left');
  }
}

async function memberExists(run: Run, userId: string): Promise<boolean | null> {
  const { data, error } = await run.service.rpc('service_member_exists', { p_user_id: userId });
  return error ? null : data === true;
}

async function finalize(run: Run, signupId: string, userId: string | null) {
  return (await callRpc(run.service, 'signup_finalize', {
    p_signup_id: signupId,
    p_auth_user_id: userId,
  })) as { status: 'pending_verification' | 'active' };
}

/**
 * Whether the user with the signup's id is the one an earlier or parallel `verify` of this signup made.
 * A lookup that fails is an error and keeps the draft: nothing says whose account holds the address.
 */
async function ownUserExists(run: Run, signupId: string): Promise<boolean> {
  const { data, error } = await run.service.auth.admin.getUserById(signupId);
  if (error && error.status !== 404 && error.code !== 'user_not_found') {
    run.log.error('user_lookup_failed', { reason: error.code ?? 'unknown' });
    throw new EdgeError('edgeErrors.errors.serverError', 500);
  }
  return data.user?.app_metadata?.created_by === 'signup';
}

export async function verify(
  run: Run,
  request: Extract<SignupRequest, { action: 'verify' }>,
): Promise<SignupVerifyResponse> {
  const { signupId, emailCode } = request;
  // Without a phone code SQL ignores the phone hash, so any value does for the call.
  const phoneCode = request.phoneCode ?? '';
  const draft = await readDraft(run, signupId);
  const answer = (await callRpc(run.service, 'signup_verify', {
    p_signup_id: signupId,
    ...(await hashes(
      run.pepper,
      { email: draft?.email ?? '', phone: draft?.phone ?? '' },
      { email: emailCode, phone: phoneCode },
    )),
  })) as SignupVerifyResponse & { phoneVerified?: boolean };
  if (!answer.verified) return answer;
  // The mode SQL applied to this signup: a switch flipped since then changes nothing for it.
  const sms = answer.phoneVerified === true;
  if (!draft) throw new EdgeError('edgeErrors.errors.serverError', 500);

  // The signup's id is the user's id, so a repeated `verify` finds the user it already made.
  // Of two calls inside GoTrue at the same moment, it may answer the loser with a 500 instead: that
  // one fails here and the other finishes the signup.
  // With SMS on, the number is confirmed (it was texted a code). With it off the number is not given
  // to GoTrue at all: it would sit there unconfirmed, and the project may have no phone provider.
  const { data, error } = await run.service.auth.admin.createUser({
    id: signupId,
    email: draft.email,
    ...(sms && { phone: draft.phone, phone_confirm: true }),
    password_hash: draft.password_hash,
    email_confirm: true,
    app_metadata: { created_by: 'signup' },
  });
  let userId = data.user?.id;
  if (error?.code === 'email_exists' || error?.code === 'phone_exists') {
    if (!(await ownUserExists(run, signupId))) {
      // The same answer as for a new account: nothing tells whether the address is registered.
      return { verified: true, status: (await finalize(run, signupId, null)).status };
    }
    userId = signupId;
  } else if (error || !userId) {
    run.log.error('create_user_failed', { reason: error?.code ?? 'no_user' });
    throw new EdgeError('edgeErrors.errors.serverError', 500);
  }

  let status: 'pending_verification' | 'active';
  try {
    status = (await finalize(run, signupId, userId)).status;
  } catch (failure) {
    // A lost answer may hide a committed row, so the user goes only if there is surely no member.
    // When that cannot be told, the `auth-orphans` job removes it later.
    if ((await memberExists(run, userId)) === false) await deleteUser(run, userId);
    throw failure;
  }
  // Finalize writes nothing for an account that already exists: the new user would have no member.
  if ((await memberExists(run, userId)) === false) await deleteUser(run, userId);
  return { verified: true, status };
}

export function signupHandler(env: Env, deps: SignupDeps) {
  const now = deps.now ?? Date.now;
  return handle(
    {
      name: 'signup',
      methods: ['POST'],
      origins: allowedOrigins(env),
      schema: signupRequestSchema,
      ...(deps.write && { write: deps.write }),
    },
    async ({ req, body, log }) => {
      let run: Run;
      try {
        const config = loadConfig(env);
        if (!config.CODE_HMAC_PEPPER) throw new Error('CODE_HMAC_PEPPER');
        run = {
          config,
          pepper: config.CODE_HMAC_PEPPER,
          service: deps.service(),
          providers: deps.providers(config),
          ip: clientIp(req, env),
          log,
          now,
        };
      } catch {
        log.error('configuration_invalid');
        throw new EdgeError('edgeErrors.errors.notConfigured', 503);
      }
      if (run.ip) {
        await takeCounter(
          run.service,
          run.pepper,
          { kind: 'fn_ip', subject: run.ip, max: IP_CALLS_PER_HOUR, unit: 'hour' },
          now,
        );
      }
      switch (body.action) {
        case 'start':
          await verifyHuman(run.config, body.turnstileToken, run.ip, log, deps.fetch);
          return await start(run, body.input, requestLanguage(body.input, req));
        case 'resend':
          await verifyHuman(run.config, body.turnstileToken, run.ip, log, deps.fetch);
          return await resend(run, body.signupId);
        case 'verify':
          return await verify(run, body);
      }
    },
  );
}
