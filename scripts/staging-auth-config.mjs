#!/usr/bin/env node
// Applies the auth settings of supabase/config.jsonc to the staging project with the Management API,
// with a dry run and a read-back (decision 21; used instead of `supabase config push`).
//   node scripts/staging-auth-config.mjs [--dry-run]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  ROOT,
  StagingError,
  assertStagingProject,
  consoleIo,
  loadStagingEnv,
  managementApi,
  need,
  runAsScript,
} from './lib/staging.mjs';

/** Constants of this script: no key in CLI 3.7 for the first, and no committed rate limit. */
export const SMS_OTP_EXP = 1800;
export const RATE_LIMIT_EMAIL = 30;
export const RATE_LIMIT_SMS = 30;

/** Fields whose values are never printed, and which the API may not return as they were sent. */
export const SECRET_FIELDS = ['hook_send_email_secrets', 'hook_send_sms_secrets'];

/** JSON with comments and trailing commas, as the CLI reads config.jsonc. */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    if (text[i] === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (text.startsWith('//', i)) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (text.startsWith('/*', i)) {
      i = text.indexOf('*/', i + 2) + 2;
    } else {
      if (text[i] === '}' || text[i] === ']') out = out.replace(/,(\s*)$/, '$1');
      out += text[i];
      i += 1;
    }
  }
  return JSON.parse(out);
}

/** Site and redirect addresses come from the environment, never from the committed local ones. */
export function appOrigins(values) {
  need(values, 'APP_ORIGINS');
  const origins = values.APP_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const origin of origins) {
    let ok = false;
    try {
      const url = new URL(origin);
      ok = url.origin === origin && url.protocol === 'https:';
    } catch {
      ok = false;
    }
    if (!ok) throw new StagingError('APP_ORIGINS must be https origins, comma separated.');
  }
  if (origins.length === 0) throw new StagingError('APP_ORIGINS is empty.');
  return origins;
}

export function desiredAuthConfig(config, values, ref) {
  need(values, 'SEND_EMAIL_HOOK_SECRET', 'SEND_SMS_HOOK_SECRET');
  const { auth } = config;
  const origins = appOrigins(values);
  const functions = `https://${ref}.supabase.co/functions/v1`;
  return {
    site_url: origins[0],
    uri_allow_list: origins.join(','),
    disable_signup: auth.enable_signup === false,
    jwt_exp: auth.jwt_expiry,
    refresh_token_rotation_enabled: auth.enable_refresh_token_rotation,
    security_refresh_token_reuse_interval: auth.refresh_token_reuse_interval,
    password_min_length: auth.minimum_password_length,
    mailer_secure_email_change_enabled: auth.email.double_confirm_changes,
    mailer_autoconfirm: !auth.email.enable_confirmations,
    security_update_password_require_reauthentication: auth.email.secure_password_change,
    sms_autoconfirm: !auth.sms.enable_confirmations,
    mailer_otp_length: auth.email.otp_length,
    mailer_otp_exp: auth.email.otp_expiry,
    sms_otp_exp: SMS_OTP_EXP,
    mfa_totp_enroll_enabled: auth.mfa?.totp?.enroll_enabled === true,
    mfa_totp_verify_enabled: auth.mfa?.totp?.verify_enabled === true,
    rate_limit_email_sent: RATE_LIMIT_EMAIL,
    rate_limit_sms_sent: RATE_LIMIT_SMS,
    hook_custom_access_token_enabled: auth.hook.custom_access_token.enabled,
    hook_custom_access_token_uri: auth.hook.custom_access_token.uri,
    hook_send_email_enabled: auth.hook.send_email.enabled,
    hook_send_email_uri: `${functions}/send-email`,
    hook_send_email_secrets: values.SEND_EMAIL_HOOK_SECRET,
    hook_send_sms_enabled: auth.hook.send_sms.enabled,
    hook_send_sms_uri: `${functions}/send-sms`,
    hook_send_sms_secrets: values.SEND_SMS_HOOK_SECRET,
  };
}

/** One line per field that differs; secret values are never part of it. */
export function diffLines(desired, current) {
  const lines = [];
  for (const [name, value] of Object.entries(desired)) {
    const unknown = !(name in current);
    if (SECRET_FIELDS.includes(name)) {
      lines.push(`  ${name}: (secret, will be sent)`);
    } else if (unknown) {
      lines.push(`  ${name}: (unknown field) -> ${JSON.stringify(value)}`);
    } else if (current[name] !== value) {
      lines.push(`  ${name}: ${JSON.stringify(current[name])} -> ${JSON.stringify(value)}`);
    }
  }
  return lines;
}

export function mismatches(desired, current) {
  return Object.entries(desired)
    .filter(([name, value]) =>
      SECRET_FIELDS.includes(name) ? !current[name] : current[name] !== value,
    )
    .map(([name]) => name);
}

export async function main(argv, deps = {}) {
  const { root = ROOT, env = process.env, io = consoleIo, fetch: send } = deps;
  const dryRun = argv.includes('--dry-run');
  if (argv.some((a) => a !== '--dry-run')) {
    throw new StagingError('usage: staging-auth-config.mjs [--dry-run]');
  }
  const values = loadStagingEnv({ root, env });
  const ref = assertStagingProject(values, { root });
  const config = parseJsonc(readFileSync(join(root, 'supabase/config.jsonc'), 'utf8'));
  const desired = desiredAuthConfig(config, values, ref);
  const path = `/v1/projects/${ref}/config/auth`;

  if (dryRun) {
    const current = await managementApi(values, path, { fetch: send });
    io.out('auth-config --dry-run: current -> desired');
    for (const line of diffLines(desired, current)) io.out(line);
    return 0;
  }
  await managementApi(values, path, { method: 'PATCH', body: desired, fetch: send });
  const after = await managementApi(values, path, { fetch: send });
  const bad = mismatches(desired, after);
  if (bad.length > 0) {
    io.err(`auth-config: these fields did not take the value sent: ${bad.join(', ')}`);
    return 1;
  }
  io.out(`auth-config: applied and read back (${Object.keys(desired).length} fields).`);
  return 0;
}

runAsScript(import.meta.url, main);
