#!/usr/bin/env node
// The staging gate: the whole product against a real GoTrue and the real edge functions (M4b.8).
//
//   DM_SLOT=9 node scripts/staging-gate.mjs --local     a prepared local full stack (CI, no secrets)
//   node scripts/staging-gate.mjs                        staging, configured by GATE_* variables:
//     GATE_SUPABASE_URL, GATE_PUBLISHABLE_KEY, GATE_SERVICE_KEY, GATE_FUNCTIONS_URL,
//     GATE_APP_ORIGINS, GATE_SINK_TOKEN, GATE_CRON_KEY, GATE_PERSONA_PASSWORDS_FILE
//
// Every step prints PASS, FAIL or SKIP; any FAIL or SKIP gives a non-zero exit. No GATE_ value, key,
// password or address is ever printed. The steps that write are refused unless the database says it
// is a test environment. What the gate creates it removes, except what the product keeps by design
// (audit rows, and active members, which are suspended because they can never be deleted).
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

import { LOCAL_HOSTS, parseEnvText, psql } from './lib/stack.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHAPTER_1 = 'c0a00000-0000-4000-8000-000000000001';
const LOCKED = {
  pending: 'account_pending',
  suspended: 'account_suspended',
  expelled: 'account_expelled',
};
/**
 * Whether a sign-in was refused for the member's status. A member suspended or expelled through the
 * app is also banned in GoTrue, which then refuses before the access-token hook runs.
 */
const refusedAs = (answer, status) =>
  (answer.status === 403 && answer.json?.msg === LOCKED[status]) ||
  (status !== 'pending' && answer.json?.error_code === 'user_banned');
const BAD_ORIGIN = 'https://not-allowed.example.org';
const MIB = 1024 * 1024;

export class GateError extends Error {}

export function check(condition, message) {
  if (!condition) throw new GateError(message);
}

/** The id the fixtures give a persona: `md5('dm:' || key)::uuid`. */
export function personaId(key) {
  const h = createHash('md5').update(`dm:${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---- configuration ----------------------------------------------------------------------------

const REMOTE_NAMES = [
  'GATE_SUPABASE_URL',
  'GATE_PUBLISHABLE_KEY',
  'GATE_SERVICE_KEY',
  'GATE_FUNCTIONS_URL',
  'GATE_APP_ORIGINS',
  'GATE_SINK_TOKEN',
  'GATE_CRON_KEY',
  'GATE_PERSONA_PASSWORDS_FILE',
];

const trimSlash = (value) => value.replace(/\/+$/, '');
const list = (value) =>
  String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

function readPersonaStatuses(root, read) {
  const file = JSON.parse(read(join(root, 'supabase/fixtures/personas.json')));
  return Object.fromEntries(file.personas.map((p) => [p.key, p.status]));
}

/**
 * The gate's settings. Errors name the missing variables, never their values.
 * @returns the configuration, with `personas` as `{ key: { id, email, password, status } }`
 */
export function loadConfig({ local, env, root = ROOT, read = (f) => readFileSync(f, 'utf8') }) {
  const statuses = readPersonaStatuses(root, read);
  const publicPassword = JSON.parse(
    read(join(root, 'supabase/fixtures/e2e-credentials.json')),
  ).password;
  const withStatus = (personas) =>
    Object.fromEntries(
      Object.entries(personas).map(([key, p]) => [
        key,
        {
          id: p.id ?? personaId(key),
          email: p.email,
          password: p.password ?? publicPassword,
          status: statuses[key] ?? 'active',
        },
      ]),
    );

  if (local) {
    const slot = Number(env.DM_SLOT);
    if (!env.DM_SLOT || !Number.isInteger(slot) || slot < 1 || slot > 11) {
      throw new GateError('--local needs DM_SLOT (1 to 11)');
    }
    const dir = join(root, '.db-slots', String(slot));
    const stack = parseEnvText(read(join(dir, 'stack.env')));
    const fn = parseEnvText(read(join(root, 'supabase/functions/.env.example')));
    const url = trimSlash(stack.SUPABASE_URL ?? '');
    check(LOCAL_HOSTS.has(new URL(url).hostname), '--local only runs against this machine');
    return {
      local: true,
      slot,
      url,
      publishableKey: stack.SUPABASE_ANON_KEY,
      serviceKey: stack.SUPABASE_SERVICE_ROLE_KEY,
      functionsUrl: `${url}/functions/v1`,
      appOrigins: [`http://localhost:${5000 + slot}`, `http://127.0.0.1:${5000 + slot}`],
      sinkToken: fn.SINK_VIEW_TOKEN,
      cronKey: fn.CRON_SECRET,
      publicPassword,
      personas: withStatus(JSON.parse(read(join(dir, 'personas.json')))),
    };
  }

  const missing = REMOTE_NAMES.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new GateError(`missing ${missing.join(', ')} (or use --local)`);
  }
  const passwords = JSON.parse(read(env.GATE_PERSONA_PASSWORDS_FILE));
  return {
    local: false,
    url: trimSlash(env.GATE_SUPABASE_URL),
    publishableKey: env.GATE_PUBLISHABLE_KEY,
    serviceKey: env.GATE_SERVICE_KEY,
    functionsUrl: trimSlash(env.GATE_FUNCTIONS_URL),
    appOrigins: list(env.GATE_APP_ORIGINS),
    sinkToken: env.GATE_SINK_TOKEN,
    cronKey: env.GATE_CRON_KEY,
    publicPassword,
    personas: withStatus(passwords),
  };
}

/** Every value that must not reach the output, longest first. */
export function secretsOf(config) {
  return [
    config.url,
    config.functionsUrl,
    config.publishableKey,
    config.serviceKey,
    config.sinkToken,
    config.cronKey,
    config.publicPassword,
    ...config.appOrigins,
    ...Object.values(config.personas).flatMap((p) => [p.password, p.email]),
  ]
    .filter((value) => typeof value === 'string' && value.length > 3)
    .sort((a, b) => b.length - a.length);
}

export function scrub(text, secrets) {
  let out = String(text);
  for (const secret of secrets) out = out.split(secret).join('[hidden]');
  // Tokens the run received, such as a session's.
  return out.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[hidden]');
}

// ---- small files ------------------------------------------------------------------------------

/** A valid PDF of `pages` pages, built by hand so the gate needs no PDF library. */
export function samplePdf(pages) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let i = 0; i < pages; i += 1) {
    const content = `BT /F1 14 Tf 60 780 Td (Fictional gate document, page ${i + 1}.) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  }
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/** A square noise PNG: it barely compresses, so 800 pixels give almost the bucket's 2 MiB. */
export function noisePng(side = 800) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = randomBytes(side * (side * 3 + 1));
  for (let y = 0; y < side; y += 1) raw[y * (side * 3 + 1)] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw, { level: 1 })),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

// ---- the HTTP client --------------------------------------------------------------------------

export function createApi(config, { fetch: fetcher, sleep }) {
  async function call(url, { method = 'GET', token, key, headers = {}, body, raw, binary } = {}) {
    const apikey = key ?? config.publishableKey;
    const init = {
      method,
      headers: {
        apikey,
        authorization: `Bearer ${token ?? apikey}`,
        ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
    };
    let response;
    for (let attempt = 0; ; attempt += 1) {
      response = await fetcher(url, init);
      // GoTrue's own limits (a function answers 429 with an `error` body and is not retried).
      if (response.status !== 429 || !url.includes('/auth/v1/') || attempt >= 4) break;
      await sleep(15_000);
    }
    if (binary) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      return { status: response.status, headers: response.headers, bytes, json: null };
    }
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, headers: response.headers, json };
  }

  const auth = (path, options) => call(`${config.url}/auth/v1/${path}`, options);
  const fn = (name, options = {}) => call(`${config.functionsUrl}/${name}`, options);

  async function rpc(name, args, token, key) {
    const answer = await call(`${config.url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      body: args ?? {},
      token,
      key,
    });
    return answer;
  }

  /** An RPC that must succeed; the message names the RPC and the database's key only. */
  async function ok(name, args, token, key) {
    const answer = await rpc(name, args, token, key);
    check(
      answer.status >= 200 && answer.status < 300,
      `${name} answered ${answer.status} ${answer.json?.message ?? ''}`,
    );
    return answer.json;
  }

  const signIn = (email, password) =>
    auth('token?grant_type=password', { method: 'POST', body: { email, password } });

  async function sink(to) {
    const answer = await fn(`dev-sink?to=${encodeURIComponent(to)}&limit=100`, {
      headers: { 'x-dm-sink-token': config.sinkToken },
    });
    check(answer.status === 200, `dev-sink answered ${answer.status}`);
    return answer.json.items;
  }

  return { call, auth, fn, rpc, ok, signIn, sink };
}

export const codeIn = (message) =>
  /(?<!\d)\d{6}(?!\d)/.exec(`${message?.text ?? ''}\n${message?.subject ?? ''}`)?.[0] ?? '';

const claimsOf = (jwt) =>
  JSON.parse(Buffer.from(String(jwt).split('.')[1] ?? '', 'base64url').toString('utf8'));

// ---- the steps --------------------------------------------------------------------------------

/** What the steps share: the clients, the accounts they made and what to undo at the end. */
export function createContext(config, deps) {
  const api = createApi(config, deps);
  const run = `${deps.now().toString(36)}${randomInt(0, 1296).toString(36)}`;
  const tokens = new Map();
  const context = {
    config,
    api,
    run,
    sleep: deps.sleep,
    now: deps.now,
    resetLimits: deps.resetLimits ?? (async () => {}),
    cleanups: [],
    jobs: [],
    made: {},

    persona(key) {
      const persona = config.personas[key];
      check(persona, `the persona ${key} is not listed`);
      return persona;
    },

    /** An access token of a persona, signed in once. */
    async token(key) {
      const cached = tokens.get(key);
      if (cached) return cached;
      const persona = context.persona(key);
      const answer = await api.signIn(persona.email, persona.password);
      check(answer.status === 200, `sign-in of ${key} answered ${answer.status}`);
      tokens.set(key, answer.json.access_token);
      return answer.json.access_token;
    },

    /** The first new message for `to` after `after`, which `match` accepts. */
    async waitForMessage(to, after = 0, match = () => true) {
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const found = (await api.sink(to)).find((m) => m.id > after && match(m));
        if (found) return found;
        await deps.sleep(500);
      }
      throw new GateError('no message arrived in the sink');
    },

    async newestId(to) {
      return (await api.sink(to))[0]?.id ?? 0;
    },

    freshPerson(label) {
      context.count = (context.count ?? 0) + 1;
      return {
        firstName: 'Gate',
        lastName: `${label}-${run}-${context.count}`,
        email: `gate-${run}-${context.count}@example.org`,
        phone: `+3590005${String(randomInt(0, 100_000)).padStart(5, '0')}`,
        demId: `DEM-G-${run.slice(-10).toUpperCase()}-${context.count}`,
        birthDate: `${new Date(deps.now()).getUTCFullYear() - 19}-03-20`,
        password: `Gate!${randomBytes(9).toString('base64url')}a1`,
      };
    },
  };
  return context;
}

async function signupFunction(context, body) {
  return context.api.fn('signup', { method: 'POST', body });
}

/**
 * Signup through the function with the codes of the sink. Returns the status SQL gave. The answer of `start` says
 * whether a code was texted (the phone_verification switch); without one, no message may reach the phone.
 */
export async function signUp(context, person, { token = null, language = 'bg' } = {}) {
  const { api } = context;
  await context.resetLimits();
  const options = await api.ok('signup_options', {});
  const email = token ? person.invitationEmail : person.email;
  const before = {
    email: await context.newestId(email),
    phone: await context.newestId(person.phone),
  };
  const started = await signupFunction(context, {
    action: 'start',
    input: {
      memberType: 'active',
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone,
      birthDate: person.birthDate,
      chapterId: CHAPTER_1,
      demId: person.demId,
      childDemId: null,
      password: person.password,
      consents: { privacy: true, terms: true, photo: true },
      consentVersions: options.consentVersions,
      invitationToken: token,
      language,
    },
  });
  check(
    started.status === 200,
    `signup start answered ${started.status} ${started.json?.error?.key ?? ''}`,
  );
  check(!('emailCode' in started.json), 'signup start answered a code');
  context.phoneCodes = started.json.phoneCode === true;
  // The local stack always tests the text messages, whatever staging runs with.
  check(
    context.phoneCodes || !context.config.local,
    'the phone codes are off on the local stack (npm run stack:prepare turns them on)',
  );
  const emailCode = codeIn(await context.waitForMessage(email, before.email));
  const phoneCode = context.phoneCodes
    ? codeIn(await context.waitForMessage(person.phone, before.phone))
    : null;
  check(emailCode && (phoneCode || !context.phoneCodes), 'the codes are not in the messages');
  check(
    context.phoneCodes || (await context.newestId(person.phone)) === before.phone,
    'a text message was sent although the phone codes are off',
  );
  const verified = await signupFunction(context, {
    action: 'verify',
    signupId: started.json.signupId,
    emailCode,
    ...(phoneCode ? { phoneCode } : {}),
  });
  check(
    verified.status === 200 && verified.json.verified,
    `signup verify answered ${verified.status}`,
  );
  return verified.json.status;
}

/** Signs the new member in and remembers to remove or suspend them at the end. */
async function firstSignIn(context, person) {
  const answer = await context.api.signIn(person.signInEmail, person.password);
  check(answer.status === 200, `the new member could not sign in (${answer.status})`);
  person.id = answer.json.user.id;
  person.session = answer.json;
  return person;
}

async function suspendAtEnd(context, person) {
  context.cleanups.push(async () => {
    const token = await context.token('u-admin');
    const answer = await context.api.rpc(
      'set_member_status',
      { p_user_id: person.id, p_to: 'suspended', p_reason: 'Removed by the staging gate' },
      token,
    );
    // Already suspended is what we want.
    check(answer.status === 200 || answer.status === 403, `suspend answered ${answer.status}`);
  });
}

export const STEPS = {
  async health(context) {
    const { api, config } = context;
    const key = { 'x-dm-cron-key': config.cronKey };
    const first = await api.fn('health', { headers: key });
    check(first.status === 200 && first.json?.ok === true, `health answered ${first.status}`);
    const { providers, env, clientIpTag } = first.json;
    check(env === 'local' || env === 'staging', 'the functions do not run as local or staging');
    const email = config.local ? ['sink'] : ['sink', 'gmail', 'resend'];
    const sms = config.local ? ['sink'] : ['sink', 'twilio'];
    check(email.includes(providers?.email) && sms.includes(providers?.sms), 'unexpected providers');
    check(
      typeof clientIpTag === 'string',
      'clientIpTag is null: the client address header is wrong',
    );
    const forged = {
      ...key,
      'x-forwarded-for': '198.51.100.7',
      'x-real-ip': '198.51.100.8',
      // The local gateway passes this one through, so only hosted can prove it (spike 3a).
      ...(config.local ? {} : { 'cf-connecting-ip': '198.51.100.9' }),
    };
    const second = await api.fn('health', { headers: forged });
    check(second.json?.clientIpTag === clientIpTag, 'a forged header changed the client address');
    return `env ${env}, email ${providers.email}, sms ${providers.sms}`;
  },

  /** Runs before anything writes: refuses a database that is not a test environment. */
  async environment(context) {
    const { api, config } = context;
    const health = await api.fn('health', { headers: { 'x-dm-cron-key': config.cronKey } });
    check(health.json?.env === 'local' || health.json?.env === 'staging', 'not local or staging');
    const probe = await api.rpc(
      'service_gate_probe',
      { p_user_id: context.persona('u-member').id },
      config.serviceKey,
      config.serviceKey,
    );
    check(
      probe.status === 200,
      'internal.settings env is absent (this would be production): no write step runs',
    );
    const chapters = await api.ok('chapter_list', {}, await context.token('u-member'));
    check(
      chapters.some((chapter) => chapter.isFictional),
      'no fictional fixture data: this is not staging',
    );
    return 'env present, fictional fixtures present';
  },

  async locked(context) {
    const { api, config } = context;
    for (const [key, status] of [
      ['u-s11', 'pending'],
      ['u-s10', 'suspended'],
    ]) {
      const persona = context.persona(key);
      const answer = await api.signIn(persona.email, persona.password);
      check(refusedAs(answer, status), `${key} was not refused with ${LOCKED[status]}`);
    }
    const email = `gate-${context.run}-nomember@example.org`;
    const password = `Gate!${randomBytes(9).toString('base64url')}a1`;
    const created = await api.auth('admin/users', {
      method: 'POST',
      key: config.serviceKey,
      body: { email, password, email_confirm: true },
    });
    check(
      created.status === 200,
      `creating a user without a member row answered ${created.status}`,
    );
    try {
      const answer = await api.signIn(email, password);
      check(
        answer.status === 403 && answer.json?.msg === 'account_missing',
        'a user without a member row was not refused with account_missing',
      );
    } finally {
      await api.auth(`admin/users/${created.json.id}`, {
        method: 'DELETE',
        key: config.serviceKey,
      });
    }
    return 'pending, suspended and member-less accounts are refused';
  },

  async personas(context) {
    const { api, config } = context;
    let signedIn = 0;
    let refused = 0;
    for (const [key, persona] of Object.entries(config.personas)) {
      const answer = await api.signIn(persona.email, persona.password);
      const locked = LOCKED[persona.status];
      if (locked) {
        check(refusedAs(answer, persona.status), `${key} was not refused with ${locked}`);
        refused += 1;
      } else {
        check(answer.status === 200, `sign-in of ${key} answered ${answer.status}`);
        signedIn += 1;
        if (key === 'u-member') {
          const claims = claimsOf(answer.json.access_token);
          check(
            claims.app_status && claims.app_member_type,
            'the token lacks app_status or app_member_type',
          );
          const refreshed = await api.auth('token?grant_type=refresh_token', {
            method: 'POST',
            body: { refresh_token: answer.json.refresh_token },
          });
          check(refreshed.status === 200, `the refresh answered ${refreshed.status}`);
        }
      }
      if (!config.local) {
        const other = await api.signIn(persona.email, config.publicPassword);
        check(other.status !== 200, `${key} accepts the public local test password`);
      }
    }
    return `${signedIn} signed in, ${refused} refused`;
  },

  async signup(context) {
    const { api } = context;
    const officer = await context.token('u-officer');
    const admin = await context.token('u-admin');
    const verifier = await context.token('u-national-officer');
    const decide = (userId, decision, token) =>
      api.rpc(
        'verification_decide',
        {
          p_user_id: userId,
          p_decision: decision,
          p_reason: 'Staging gate check',
          p_request_id: randomUUID(),
        },
        token,
      );
    const createdBy = async (id) => {
      const user = await api.auth(`admin/users/${id}`, { key: context.config.serviceKey });
      check(user.json?.app_metadata?.created_by === 'signup', 'the user was not created by signup');
    };
    /** Removed at the end if it is still pending: rejecting erases the applicant. */
    const rejectAtEnd = (person) =>
      context.cleanups.push(async () => {
        const token = await context.token('u-national-officer');
        const answer = await decide(person.id, 'reject', token);
        check([200, 404].includes(answer.status), `reject answered ${answer.status}`);
      });
    const idOf = async (email) => {
      const found = await api.ok('verification_list', {}, verifier);
      const items = Array.isArray(found) ? found : (found?.items ?? []);
      const item = items.find((entry) => JSON.stringify(entry).includes(email));
      check(item, 'the applicant is not in the verification queue');
      return item.userId;
    };

    // A public signup lands pending; a secretary cannot approve it, the national coordinator can.
    const open = context.freshPerson('Open');
    open.signInEmail = open.email;
    check(
      (await signUp(context, open)) === 'pending_verification',
      'a public signup did not land pending',
    );
    open.id = await idOf(open.email);
    rejectAtEnd(open);
    check((await decide(open.id, 'approve', officer)).status === 403, 'a secretary could approve');
    check(
      (await decide(open.id, 'approve', verifier)).status === 200,
      'the coordinator could not approve',
    );
    await firstSignIn(context, open);
    await createdBy(open.id);
    await suspendAtEnd(context, open);
    context.made.member = open;

    // Invitations: the secretary's lands pending, the administrator's lands active.
    const invite = async (person, token) => {
      const before = await context.newestId(person.invitationEmail);
      const invitation = await api.ok(
        'invitation_create',
        {
          p: {
            email: person.invitationEmail,
            firstName: person.firstName,
            lastName: person.lastName,
            memberType: 'active',
            chapterId: CHAPTER_1,
            demId: person.demId,
            childDemId: null,
          },
          p_request_id: randomUUID(),
        },
        token,
      );
      context.cleanups.push(async () => {
        await api.rpc(
          'invitation_revoke',
          { p_id: invitation.id, p_request_id: randomUUID() },
          token,
        );
      });
      await context.resetLimits();
      const mailed = await api.fn('invitation-email', {
        method: 'POST',
        token,
        body: { invitationId: invitation.id, token: invitation.token },
      });
      check(
        mailed.status === 200 && mailed.json?.queued === true,
        `invitation-email answered ${mailed.status}`,
      );
      const mail = await context.waitForMessage(person.invitationEmail, before);
      const link = /https?:\/\/\S+\/invite\/[A-Za-z0-9]+/.exec(mail.text)?.[0] ?? '';
      check(
        link === `${context.config.appOrigins[0]}/invite/${invitation.token}`,
        'the invitation link is wrong',
      );
      return invitation.token;
    };

    const invited = context.freshPerson('Invited');
    invited.invitationEmail = `inv-${invited.email}`;
    invited.signInEmail = invited.invitationEmail;
    // The form says another address: the invitation's address wins.
    const pendingToken = await invite(invited, officer);
    check(
      (await signUp(context, invited, { token: pendingToken })) === 'pending_verification',
      "a secretary's invitation did not land pending",
    );
    invited.id = await idOf(invited.invitationEmail);
    rejectAtEnd(invited);

    const approved = context.freshPerson('Approved');
    approved.invitationEmail = approved.email;
    approved.signInEmail = approved.email;
    const activeToken = await invite(approved, admin);
    check(
      (await signUp(context, approved, { token: activeToken })) === 'active',
      "an administrator's invitation did not land active",
    );
    await firstSignIn(context, approved);
    await createdBy(approved.id);
    await suspendAtEnd(context, approved);
    context.made.approved = approved;
    return '3 signups: approved by a verifier, invited pending, invited active';
  },

  async suspension(context) {
    const { api, config } = context;
    const person = context.made.approved;
    check(person?.session, 'no active throwaway member (the signup step failed)');
    const admin = await context.token('u-admin');
    const probe = async () =>
      api.ok('service_gate_probe', { p_user_id: person.id }, config.serviceKey, config.serviceKey);
    const set = (status, reason) =>
      api.ok(
        'set_member_status',
        { p_user_id: person.id, p_to: status, p_reason: reason, p_request_id: randomUUID() },
        admin,
      );
    await set('suspended', 'Staging gate: suspension check');
    const locked = await probe();
    check(locked.bannedUntil, 'banned_until is not set');
    check(locked.sessions === 0 && locked.refreshTokens === 0, 'sessions or refresh tokens remain');
    const refresh = await api.auth('token?grant_type=refresh_token', {
      method: 'POST',
      body: { refresh_token: person.session.refresh_token },
    });
    check(refresh.status !== 200, "a suspended member's refresh token still works");
    await set('active', 'Staging gate: reinstated');
    check((await probe()).bannedUntil === null, 'banned_until is still set after reinstating');
    return 'banned and signed out, then reinstated';
  },

  async contact(context) {
    const { api } = context;
    const person = context.made.member;
    check(person?.session, 'no throwaway member (the signup step failed)');
    const signedIn = await api.signIn(person.signInEmail, person.password);
    check(signedIn.status === 200, 'sign-in failed');
    const token = signedIn.json.access_token;
    const newEmail = `changed-${person.email}`;
    const newPhone = `+3590006${String(randomInt(0, 100_000)).padStart(5, '0')}`;
    const verify = async (type, target, code) => {
      const answer = await api.auth('verify', {
        method: 'POST',
        body: { type, ...target, token: code },
      });
      check(answer.status === 200, `${type} verification answered ${answer.status}`);
    };

    await context.resetLimits();
    await context.sleep(1_100);
    const before = {
      old: await context.newestId(person.signInEmail),
      new: await context.newestId(newEmail),
    };
    const changed = await api.auth('user', { method: 'PUT', token, body: { email: newEmail } });
    check(changed.status === 200, `the email change answered ${changed.status}`);
    const oldCode = codeIn(await context.waitForMessage(person.signInEmail, before.old));
    const newCode = codeIn(await context.waitForMessage(newEmail, before.new));
    await verify('email_change', { email: person.signInEmail }, oldCode);
    await verify('email_change', { email: newEmail }, newCode);
    person.signInEmail = newEmail;

    if (context.phoneCodes) {
      const smsBefore = await context.newestId(newPhone);
      const phoneAnswer = await api.auth('user', {
        method: 'PUT',
        token,
        body: { phone: newPhone },
      });
      check(phoneAnswer.status === 200, `the phone change answered ${phoneAnswer.status}`);
      const sms = await context.waitForMessage(newPhone, smsBefore, (m) => m.channel === 'sms');
      await verify('phone_change', { phone: newPhone }, codeIn(sms));
    } else {
      // Email code only (DECISIONS 2026-12-23): the number is saved at once, unverified.
      const saved = await api.ok('member_phone_set', { p_phone: newPhone }, token);
      check(saved.changed === true, 'the phone number was not saved');
    }

    const me = await api.ok('get_me', {}, token);
    check(me.private?.email === newEmail, 'member_private does not hold the confirmed address');
    check(me.private?.phone === newPhone, 'member_private does not hold the confirmed number');
    const notes = JSON.stringify(await api.ok('notification_list', { p_limit: 50 }, token));
    check(notes.includes('notifications.emailChanged'), 'no emailChanged notification');
    check(notes.includes('notifications.phoneChanged'), 'no phoneChanged notification');
    return context.phoneCodes
      ? 'email and phone confirmed with codes from the sink'
      : 'email confirmed with codes from the sink, phone saved without one (phone codes are off)';
  },

  async recovery(context) {
    const { api } = context;
    const person = context.made.member;
    check(person?.session, 'no throwaway member (the signup step failed)');
    await context.sleep(1_100);
    const before = await context.newestId(person.signInEmail);
    const sent = await api.auth('recover', { method: 'POST', body: { email: person.signInEmail } });
    check(sent.status === 200, `recover answered ${sent.status}`);
    const code = codeIn(await context.waitForMessage(person.signInEmail, before));
    const verified = await api.auth('verify', {
      method: 'POST',
      body: { type: 'recovery', email: person.signInEmail, token: code },
    });
    check(verified.status === 200, `the recovery code answered ${verified.status}`);
    const password = `Gate!${randomBytes(9).toString('base64url')}b2`;
    const set = await api.auth('user', {
      method: 'PUT',
      token: verified.json.access_token,
      body: { password },
    });
    check(set.status === 200, `setting the new password answered ${set.status}`);
    person.password = password;
    check(
      (await api.signIn(person.signInEmail, password)).status === 200,
      'the new password is refused',
    );
    return 'recovered by code';
  },

  async outbox(context) {
    const { api, config } = context;
    const officer = await context.token('u-officer');
    const advisor = await context.token('u-advisor');
    const title = `Gate notice ${context.run}`;
    const titleBg = `Обява на портата ${context.run}`;
    const post = await api.ok(
      'create_post',
      {
        p_input: {
          audience: { scope: 'chapter', chapterIds: [CHAPTER_1], visibility: 'all_members' },
          translations: {
            en: { title, summary: 'A fictional check.', body: 'Sent by the staging gate.' },
            bg: {
              title: titleBg,
              summary: 'Измислена проверка.',
              body: 'Изпратено от проверката.',
            },
          },
          attachments: [],
          relatedIds: [],
          photos: [],
          pinned: false,
          publicMirror: false,
        },
        p_request_id: randomUUID(),
      },
      officer,
    );
    context.cleanups.push(async () => {
      await api.ok('archive_post', { p_id: post.id, p_request_id: randomUUID() }, advisor);
    });
    await api.ok('submit_post', { p_id: post.id, p_request_id: randomUUID() }, officer);
    const member = context.persona('u-member').email;
    const before = await context.newestId(member);
    await context.resetLimits();
    await api.ok('publish_post', { p_id: post.id, p_request_id: randomUUID() }, advisor);

    // Few rows a run, the oldest first: a local stack can hold a long backlog, and whatever a run
    // claims past the day's cap is put off until tomorrow. (On staging resetLimits does nothing.)
    let mail;
    for (let attempt = 0; attempt < 40 && !mail; attempt += 1) {
      await context.resetLimits();
      const sent = await api.fn('send-outbox', {
        method: 'POST',
        headers: { 'x-dm-cron-key': config.cronKey },
        body: { mode: 'immediate', limit: 20 },
      });
      check(sent.status === 200, `send-outbox answered ${sent.status}`);
      mail = (await api.sink(member)).find((m) => m.id > before && m.text.includes(titleBg));
      if (!mail) await context.sleep(500);
    }
    check(mail, 'the Bulgarian announcement email did not reach the sink');

    const checkpoint = await api.fn('scheduled', {
      method: 'POST',
      headers: { 'x-dm-cron-key': config.cronKey },
      body: { job: 'audit-checkpoint' },
    });
    check(checkpoint.status === 200, `audit-checkpoint answered ${checkpoint.status}`);
    check(checkpoint.json.summary?.chainOk === true, 'the audit chain is not OK');
    context.jobs.push('audit-checkpoint');
    return 'Bulgarian email sent; audit chain OK';
  },

  async jobs(context) {
    const { api, config } = context;
    for (const job of ['purge', 'sweep-storage', 'auth-orphans']) {
      const answer = await api.fn('scheduled', {
        method: 'POST',
        headers: { 'x-dm-cron-key': config.cronKey },
        body: { job },
      });
      check(answer.status === 200 && answer.json.ok === true, `${job} answered ${answer.status}`);
      context.jobs.push(job);
    }
    // `job_runs` has no grant for any API role. A job answers 200 only after `job_run_record`
    // succeeded, and a local stack can read the table too.
    if (context.jobRuns) {
      const recorded = await context.jobRuns();
      for (const job of context.jobs)
        check(recorded.includes(job), `job_runs has no row for ${job}`);
      return `${context.jobs.length} jobs recorded in job_runs`;
    }
    return `${context.jobs.length} jobs ran and were recorded`;
  },

  async ritual(context) {
    const { api, config } = context;
    const admin = await context.token('u-admin');
    const member = await context.token('u-member');
    const sizes = [];
    for (const pages of [1, 100]) {
      const bytes = samplePdf(pages);
      const reservation = await api.ok(
        'begin_resource_upload',
        {
          p_chapter_id: null,
          p_file_name: 'gate.pdf',
          p_file_type: 'pdf',
          p_file_size: bytes.length,
        },
        admin,
      );
      const uploaded = await api.call(
        `${config.url}/storage/v1/object/resources/${reservation.path}`,
        {
          method: 'POST',
          token: admin,
          raw: true,
          headers: { 'content-type': 'application/pdf' },
          body: bytes,
        },
      );
      check(uploaded.status === 200, `the upload answered ${uploaded.status}`);
      const resource = await api.ok(
        'create_resource',
        {
          p_upload_id: reservation.uploadId,
          p_input: {
            translations: { en: { title: `Gate ritual ${context.run} ${pages}`, description: '' } },
            category: 'rituals',
            language: 'both',
            fileType: 'pdf',
            fileName: 'gate.pdf',
            fileSize: bytes.length,
            version: '1.0',
            chapterId: null,
            visibility: 'all_members',
          },
          p_request_id: randomUUID(),
        },
        admin,
      );
      context.cleanups.push(async () => {
        await api.ok('archive_resource', { p_id: resource.id, p_request_id: randomUUID() }, admin);
      });
      await context.resetLimits();
      const answer = await api.fn('resource-download', {
        method: 'POST',
        token: member,
        body: { resourceId: resource.id },
      });
      check(
        answer.status === 200,
        `resource-download of ${pages} pages answered ${answer.status}; if it ran out of CPU or memory, lower RITUAL_MAX_BYTES`,
      );
      check(answer.json.watermarkedFor?.en, 'the ritual names no reader');
      const file = await api.call(answer.json.url, { binary: true });
      check(file.status === 200, `the signed URL answered ${file.status}`);
      check(new TextDecoder().decode(file.bytes.subarray(0, 5)) === '%PDF-', 'not a PDF');
      check(
        file.bytes.length > bytes.length,
        'the copy is not larger than the original (no watermark?)',
      );
      sizes.push(pages);
    }
    return `${sizes.join(' and ')} page rituals watermarked for the reader`;
  },

  async avatar(context) {
    const { api, config } = context;
    const member = await context.token('u-member');
    const userId = context.persona('u-member').id;
    const bytes = noisePng();
    check(bytes.length > 1.5 * MIB && bytes.length <= 2 * MIB, 'the fixture is not close to 2 MiB');
    const original = `${userId}/avatar/${randomUUID()}.png`;
    const object = (path) => `${config.url}/storage/v1/object/avatars/${path}`;
    const uploaded = await api.call(object(original), {
      method: 'POST',
      token: member,
      raw: true,
      headers: { 'content-type': 'image/png' },
      body: bytes,
    });
    check(uploaded.status === 200, `the upload answered ${uploaded.status}`);
    const remove = (path) =>
      api.call(`${config.url}/storage/v1/object/avatars`, {
        method: 'DELETE',
        key: config.serviceKey,
        body: { prefixes: [path] },
      });
    context.cleanups.push(async () => void (await remove(original)));
    await context.resetLimits();
    const resized = await api.fn('avatar-resize', {
      method: 'POST',
      token: member,
      body: { path: original },
    });
    check(resized.status === 200, `avatar-resize answered ${resized.status}`);
    context.cleanups.push(async () => void (await remove(resized.json.path)));
    check(resized.json.width === 512 && resized.json.height === 512, 'the copy is not 512 pixels');
    const read = (path) => api.call(object(path), { key: config.serviceKey, binary: true });
    check((await read(resized.json.path)).status === 200, 'the resized copy is missing');
    check((await read(original)).status !== 200, 'the original is still there');
    return '512 px copy, original removed';
  },

  async cors(context) {
    const { api, config } = context;
    const member = await context.token('u-member');
    const call = (origin) =>
      api.fn('resource-download', {
        method: 'POST',
        token: member,
        headers: { origin },
        // No such resource: the answer still carries the CORS headers, and nothing is logged.
        body: { resourceId: randomUUID() },
      });
    for (const origin of config.appOrigins) {
      const answer = await call(origin);
      check(answer.status !== 403, 'a configured origin was refused');
      const exposed = (answer.headers.get('access-control-expose-headers') ?? '').toLowerCase();
      check(
        exposed.includes('x-request-id') && exposed.includes('retry-after'),
        'headers are not exposed',
      );
      if (!config.local) {
        check(
          answer.headers.get('access-control-allow-origin') === origin,
          'the origin is not echoed',
        );
        const preflight = await api.fn('resource-download', {
          method: 'OPTIONS',
          headers: { origin, 'access-control-request-method': 'POST' },
        });
        check(
          preflight.status < 300 && preflight.headers.get('access-control-allow-origin') === origin,
          'the preflight is not answered for the origin',
        );
      }
    }
    const refused = await call(BAD_ORIGIN);
    check(
      refused.status === 403 && refused.json?.error?.key === 'edgeErrors.errors.originNotAllowed',
      'an origin outside the list was not refused',
    );
    return config.local
      ? 'refusal and exposed headers (the preflight and the echoed origin are checked on staging only)'
      : `${config.appOrigins.length} origins`;
  },
};

/** The order: the data rules come second, so no write step can run against production. */
export const PLAN = [
  { id: 1, name: 'health', run: STEPS.health },
  { id: 13, name: 'data rules', run: STEPS.environment, guard: true },
  { id: 2, name: 'locked accounts', run: STEPS.locked, writes: true },
  { id: 3, name: 'persona sign-in', run: STEPS.personas },
  { id: 5, name: 'signup and invitations', run: STEPS.signup, writes: true },
  { id: 4, name: 'suspension', run: STEPS.suspension, writes: true },
  { id: 6, name: 'email and phone change', run: STEPS.contact, writes: true },
  { id: 7, name: 'password recovery', run: STEPS.recovery, writes: true },
  { id: 8, name: 'outbox and audit checkpoint', run: STEPS.outbox, writes: true },
  { id: 9, name: 'jobs', run: STEPS.jobs, writes: true },
  { id: 10, name: 'ritual download', run: STEPS.ritual, writes: true },
  { id: 11, name: 'avatar resize', run: STEPS.avatar, writes: true },
  { id: 12, name: 'CORS', run: STEPS.cors },
];

/**
 * Runs the plan and the cleanup. `deps` holds `fetch`, `sleep`, `now`, `log` and, locally,
 * `resetLimits` and `jobRuns` (the stack's own database).
 */
export async function runGate(config, deps, plan = PLAN) {
  const secrets = secretsOf(config);
  const log = (line) => deps.log(scrub(line, secrets));
  const context = createContext(config, deps);
  context.jobRuns = deps.jobRuns;
  const result = { passed: 0, failed: 0, skipped: 0 };
  let writable = false;
  const reason = (error) =>
    error instanceof GateError
      ? error.message
      : `${error?.name ?? 'Error'}: ${error?.message ?? ''}`;
  try {
    for (const step of plan) {
      if (step.writes && !writable) {
        result.skipped += 1;
        log(`SKIP ${step.id} ${step.name}: the data rules did not pass, nothing is written`);
        continue;
      }
      try {
        const detail = await step.run(context);
        if (step.guard) writable = true;
        result.passed += 1;
        log(`PASS ${step.id} ${step.name}: ${detail}`);
      } catch (error) {
        result.failed += 1;
        log(`FAIL ${step.id} ${step.name}: ${reason(error)}`);
      }
    }
  } finally {
    for (const cleanup of context.cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        result.failed += 1;
        log(`FAIL cleanup: ${reason(error)}`);
      }
    }
  }
  log(`gate: ${result.passed} passed, ${result.failed} failed, ${result.skipped} skipped`);
  return result;
}

/** The exit code of a run. */
export const exitCode = (result) => (result.failed === 0 && result.skipped === 0 ? 0 : 1);

async function main(argv) {
  let config;
  try {
    config = loadConfig({ local: argv.includes('--local'), env: process.env });
  } catch (error) {
    const hint = error?.code === 'ENOENT' ? ' (run npm run stack:prepare first)' : '';
    // A file error names a path, never a value.
    console.error(
      `staging-gate: ${error instanceof Error ? error.message : 'bad configuration'}${hint}`,
    );
    return 2;
  }
  const local = config.local
    ? {
        // The stack's own counters, so that a second run on the same machine is not rate limited.
        resetLimits: async () =>
          void psql(
            config.slot,
            'delete from public.service_counters; delete from public.rate_limits;',
          ),
        jobRuns: async () =>
          psql(config.slot, 'select distinct job from public.job_runs;').split('\n'),
      }
    : {};
  const result = await runGate(config, {
    fetch,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: Date.now,
    log: (line) => console.log(line),
    ...local,
  });
  return exitCode(result);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exit(await main(process.argv.slice(2)));
}
