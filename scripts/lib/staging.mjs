// Shared helpers of the staging scripts (docs/STAGING.md). Nothing here prints a secret, and every
// command that changes a project goes through assertStagingProject first.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseEnvText } from './stack.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENV_FILE = '.env.staging.local';
export const PERSONAS_FILE = '.env.staging-personas.local';
export const API_URL = 'https://api.supabase.com';

/** Random values `secrets --generate` creates. */
export const GENERATED_SECRETS = [
  'CODE_HMAC_PEPPER',
  'CRON_SECRET',
  'SCHEDULER_KEY',
  'SINK_VIEW_TOKEN',
  'SEND_EMAIL_HOOK_SECRET',
  'SEND_SMS_HOOK_SECRET',
];

/** Everything `secrets` sends to the functions, when it has a value. */
export const FUNCTION_ENV = [
  'DM_ENV',
  'EMAIL_PROVIDER',
  'SMS_PROVIDER',
  'EMAIL_FROM',
  'EMAIL_FROM_NAME',
  'GMAIL_USER',
  'GMAIL_APP_PASSWORD',
  'RESEND_API_KEY',
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_FROM',
  'STAGING_MAIL_ALLOWLIST',
  'APP_ORIGINS',
  'CLIENT_IP_HEADER',
  'EMAIL_DAILY_MAX',
  'EMAIL_SYSTEM_RESERVE',
  'SMS_ENABLED',
  'SMS_DAILY_MAX_SIGNUP',
  'SMS_DAILY_MAX_ACCOUNT',
  'SMS_IP_DAILY_MAX',
  'SMS_PER_NUMBER_PER_HOUR',
  'SMS_ALERT_PERCENT',
  'SMS_CODE_MINUTES',
  'OUTBOX_BATCH',
  'AUDIT_CHECKPOINT_EMAIL_TO',
  'ALERT_EMAIL_TO',
  ...GENERATED_SECRETS,
];

/** Settings of the scripts themselves. */
export const SCRIPT_ENV = [
  'STAGING_PROJECT_REF',
  'PRODUCTION_PROJECT_REF',
  'SUPABASE_ACCESS_TOKEN',
  'SUPABASE_DB_PASSWORD',
  'STAGING_DB_URL',
  'STAGING_DB_CA_FILE',
  'STAGING_URL',
  'PERSONA_PASSWORDS',
  'FUNCTION_SECRETS',
];

export const KNOWN_ENV = [...new Set([...SCRIPT_ENV, ...FUNCTION_ENV])];

const SECRET_NAMES = [
  ...GENERATED_SECRETS,
  'SUPABASE_ACCESS_TOKEN',
  'SUPABASE_DB_PASSWORD',
  'STAGING_DB_URL',
  'GMAIL_APP_PASSWORD',
  'RESEND_API_KEY',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_ACCOUNT_SID',
  'PERSONA_PASSWORDS',
  'FUNCTION_SECRETS',
];

export class StagingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StagingError';
  }
}

/**
 * The settings of one run. `.env.staging.local` first, then the lines of FUNCTION_SECRETS (the
 * GitHub secret) below it, and a non-empty variable of the environment above both.
 */
export function loadStagingEnv({ root = ROOT, env = process.env } = {}) {
  const file = join(root, ENV_FILE);
  const fromFile = existsSync(file) ? parseEnvText(readFileSync(file, 'utf8')) : {};
  const fromEnv = Object.fromEntries(
    KNOWN_ENV.filter((name) => env[name]).map((name) => [name, env[name]]),
  );
  const bundle = parseEnvText(fromEnv.FUNCTION_SECRETS ?? fromFile.FUNCTION_SECRETS ?? '');
  const values = { ...bundle };
  for (const source of [fromFile, fromEnv]) {
    for (const [name, value] of Object.entries(source)) if (value) values[name] = value;
  }
  return values;
}

export function linkedRef(root = ROOT) {
  const file = join(root, 'supabase/.temp/project-ref');
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : '';
}

/** Refuses anything that is not the configured staging project. Returns its reference. */
export function assertStagingProject(values, { root = ROOT, requireLink = true } = {}) {
  const ref = values.STAGING_PROJECT_REF ?? '';
  if (!ref) throw new StagingError(`STAGING_PROJECT_REF is empty (set it in ${ENV_FILE}).`);
  if (!/^[a-z]{20}$/.test(ref)) {
    throw new StagingError('STAGING_PROJECT_REF must be the 20 lower-case letters of a project.');
  }
  if (ref === values.PRODUCTION_PROJECT_REF) {
    throw new StagingError(
      'STAGING_PROJECT_REF is the production project; refusing to do anything.',
    );
  }
  if (requireLink && linkedRef(root) !== ref) {
    throw new StagingError(
      'The linked project is not STAGING_PROJECT_REF. Run: scripts/staging.sh link',
    );
  }
  return ref;
}

export function need(values, ...names) {
  const missing = names.filter((name) => !values[name]);
  if (missing.length > 0) {
    throw new StagingError(`Missing: ${missing.join(', ')} (set them in ${ENV_FILE}).`);
  }
}

/** Replaces every secret value found in `values` (and `extra`) by `***`. */
export function redactor(values, extra = []) {
  const secrets = [...SECRET_NAMES.map((name) => values[name]), ...extra]
    .filter((value) => typeof value === 'string' && value.length >= 8)
    .flatMap((value) => [value, encodeURIComponent(value)])
    .sort((a, b) => b.length - a.length);
  return (text) => secrets.reduce((out, secret) => out.split(secret).join('***'), String(text));
}

/** Sets or appends `KEY=value` lines in `.env.staging.local`, which only the owner can read. */
export function writeEnvValues(updates, { root = ROOT } = {}) {
  const file = join(root, ENV_FILE);
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  for (const [name, value] of Object.entries(updates)) {
    const line = `${name}=${/^[A-Za-z0-9._~+/=:,@-]*$/.test(value) ? value : `'${value}'`}`;
    const index = lines.findIndex((l) => l.startsWith(`${name}=`));
    if (index >= 0) lines[index] = line;
    else lines.push(line);
  }
  writePrivate(file, `${lines.join('\n')}\n`);
}

export function writePrivate(file, text) {
  const temporary = `${file}.tmp.local`;
  writeFileSync(temporary, text, { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

/** A call of the Supabase Management API with the access token. */
export async function managementApi(values, path, { method = 'GET', body, fetch: send } = {}) {
  need(values, 'SUPABASE_ACCESS_TOKEN');
  const response = await (send ?? fetch)(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${values.SUPABASE_ACCESS_TOKEN}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    const clean = redactor(values, secretStrings(body));
    throw new StagingError(
      `Management API ${method} ${path.replace(/\?.*/, '')} failed (HTTP ${response.status}): ${clean(text).slice(0, 600)}`,
    );
  }
  return text ? JSON.parse(text) : null;
}

/** The values of a request body that an error message might echo. */
function secretStrings(body) {
  if (Array.isArray(body)) return body.map((item) => item?.value);
  if (!body || typeof body !== 'object') return [];
  return Object.entries(body)
    .filter(([name]) => /secret|key|password|token/i.test(name))
    .map(([, value]) => value);
}

/** The publishable (or anon) and service keys of the project, fetched when they are needed. */
export async function projectKeys(values, ref, deps = {}) {
  const keys = await managementApi(values, `/v1/projects/${ref}/api-keys?reveal=true`, deps);
  const find = (...tests) => {
    for (const test of tests) {
      const hit = keys.find((key) => key.api_key && test(key));
      if (hit) return hit.api_key;
    }
    return undefined;
  };
  const publishable = find(
    (k) => k.type === 'publishable',
    (k) => k.name === 'anon',
  );
  const service = find(
    (k) => k.name === 'service_role',
    (k) => k.type === 'secret',
  );
  if (!publishable || !service) {
    throw new StagingError('The project did not return a publishable key and a service key.');
  }
  return { publishable, service };
}

/**
 * The session pooler address with the password, as `postgresql://…`. Refused when it does not name
 * the staging project, so a wrong STAGING_DB_URL cannot reach another database.
 */
export function databaseUrl(values, ref, { root = ROOT } = {}) {
  need(values, 'SUPABASE_DB_PASSWORD');
  const file = join(root, 'supabase/.temp/pooler-url');
  const base = values.STAGING_DB_URL || (existsSync(file) ? readFileSync(file, 'utf8').trim() : '');
  if (!base) {
    throw new StagingError(
      'No pooler address. Run scripts/staging.sh link, or set STAGING_DB_URL (Dashboard, Connect, Session pooler).',
    );
  }
  let url;
  try {
    url = new URL(base.replace('[YOUR-PASSWORD]', 'placeholder'));
  } catch {
    throw new StagingError('The pooler address is not a postgresql:// address.');
  }
  const names = url.username === `postgres.${ref}` || url.hostname === `db.${ref}.supabase.co`;
  if (!/^postgres(ql)?:$/.test(url.protocol) || !names) {
    throw new StagingError('The database address does not belong to the staging project.');
  }
  url.port = '5432';
  url.password = encodeURIComponent(values.SUPABASE_DB_PASSWORD);
  return url.toString();
}

/** Runs one SQL text over the session pooler. TLS is verified only with STAGING_DB_CA_FILE. */
export async function runSql(values, ref, sql, { root = ROOT } = {}) {
  const url = new URL(databaseUrl(values, ref, { root }));
  const { default: pg } = await import('pg');
  const client = new pg.Client({
    host: url.hostname,
    port: Number(url.port),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.slice(1) || 'postgres',
    ssl: values.STAGING_DB_CA_FILE
      ? { ca: readFileSync(values.STAGING_DB_CA_FILE, 'utf8') }
      : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15_000,
  });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/** Runs a program and returns its output; nothing is printed here. */
export function exec(command, args, { cwd = ROOT, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (result.error ? `${command}: ${result.error.message}\n` : ''),
  };
}

/** Output of a script, injectable for tests. */
export const consoleIo = {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
};

/** Runs `main` when the file is the script that node started. */
export function runAsScript(importMetaUrl, main) {
  if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(importMetaUrl)) {
    main(process.argv.slice(2)).then(
      (code) => {
        process.exitCode = code ?? 0;
      },
      (error) => {
        console.error(error instanceof StagingError ? error.message : error.message || error);
        process.exitCode = 1;
      },
    );
  }
}
