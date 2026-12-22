import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  fakeFetch,
  fixture,
  leaked,
  REF,
  repo,
  script,
  SECRETS,
  type Fixture,
  type Main,
} from './staging-fakes';

const config = await script<{
  main: Main;
  parseJsonc: (text: string) => Record<string, unknown>;
}>('staging-auth-config.mjs');

let f: Fixture;
afterEach(() => rmSync(f.root, { recursive: true, force: true }));

/** A project that keeps what it is sent, except the fields in `ignores`. */
function project(ignores: string[] = []) {
  const state: Record<string, unknown> = { site_url: 'http://localhost:3000', jwt_exp: 3600 };
  return {
    state,
    ...fakeFetch((r) => {
      if (r.method === 'PATCH') {
        for (const [name, value] of Object.entries(r.body as Record<string, unknown>)) {
          if (!ignores.includes(name)) state[name] = value;
        }
      }
      return state;
    }),
  };
}

const run = (argv: string[], api: ReturnType<typeof project>) =>
  config.main(argv, { root: f.root, env: f.env, io: f.io, fetch: api.fetch });

describe('staging-auth-config', () => {
  it('--dry-run shows the differences, hides the secrets and writes nothing', async () => {
    f = fixture();
    const api = project();
    await expect(run(['--dry-run'], api)).resolves.toBe(0);
    expect(api.requests.map((r) => r.method)).toEqual(['GET']);
    const text = f.out.join('\n');
    expect(text).toContain('jwt_exp: 3600 -> 900');
    expect(text).toContain('hook_send_email_secrets: (secret, will be sent)');
    expect(leaked(text)).toEqual([]);
  });

  it('applies hosted addresses and constants, never local values, and reads back', async () => {
    f = fixture({ APP_ORIGINS: 'https://app.example.org,https://two.example.org' });
    const api = project();
    await expect(run([], api)).resolves.toBe(0);
    expect(api.requests.map((r) => r.method)).toEqual(['PATCH', 'GET']);
    expect(api.requests[0]?.url.pathname).toBe(`/v1/projects/${REF}/config/auth`);
    const body = api.requests[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      site_url: 'https://app.example.org',
      uri_allow_list: 'https://app.example.org,https://two.example.org',
      disable_signup: true,
      password_min_length: 10,
      mailer_autoconfirm: false,
      sms_autoconfirm: false,
      mailer_secure_email_change_enabled: true,
      security_update_password_require_reauthentication: true,
      sms_otp_exp: 1800,
      hook_send_email_uri: `https://${REF}.supabase.co/functions/v1/send-email`,
      hook_send_sms_uri: `https://${REF}.supabase.co/functions/v1/send-sms`,
      hook_send_email_secrets: SECRETS.SEND_EMAIL_HOOK_SECRET,
      hook_custom_access_token_uri: 'pg-functions://postgres/public/custom_access_token_hook',
    });
    const sent = JSON.stringify(body);
    for (const local of ['127.0.0.1', 'host.docker.internal', 'test_otp', 'content_path']) {
      expect(sent).not.toContain(local);
    }
    expect(leaked(f.out.join('\n'))).toEqual([]);
  });

  it('fails when a field reads back differently', async () => {
    f = fixture();
    await expect(run([], project(['jwt_exp']))).resolves.toBe(1);
    expect(f.out.join('\n')).toContain('jwt_exp');
  });

  it('names a rejected field without printing the token or a secret', async () => {
    f = fixture();
    const api = fakeFetch(
      () => new Response(`bad field sms_otp_exp ${SECRETS.SEND_SMS_HOOK_SECRET}`, { status: 400 }),
    );
    const error = await run([], { ...api, state: {} }).catch((e: Error) => e.message);
    expect(error).toContain('sms_otp_exp');
    expect(leaked(String(error))).toEqual([]);
  });

  it('refuses local or plain http origins', async () => {
    f = fixture({ APP_ORIGINS: 'http://localhost:5173' });
    await expect(run([], project())).rejects.toThrow('https');
  });

  it('reads the committed file', () => {
    f = fixture();
    const parsed = config.parseJsonc(
      readFileSync(path.join(repo, 'supabase/config.jsonc'), 'utf8'),
    );
    expect(parsed).toMatchObject({ auth: { enable_signup: false } });
  });
});
