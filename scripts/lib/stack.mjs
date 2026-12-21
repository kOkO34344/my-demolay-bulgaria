// Shared helpers of stack-prepare.mjs and stack-check.mjs (and their unit tests).
// The API URL and the keys come ONLY from `scripts/db-slot.sh env <N>` (supabase status of the slot's own local
// stack). A SUPABASE_URL, SUPABASE_ANON_KEY or SUPABASE_SERVICE_ROLE_KEY already in the environment is never read,
// so no remote project can be reached by an environment override. This file never prints a key.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost']);

/** An error that ends the script with a given exit code (2 = refused, 1 = failed). */
export class StackError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.name = 'StackError';
    this.code = code;
  }
}

export function parseSlot(value) {
  const slot = Number(value);
  if (!Number.isInteger(slot) || slot < 1 || slot > 11) {
    throw new StackError(`stack: slot must be an integer from 1 to 11, got "${value ?? ''}".`, 2);
  }
  return slot;
}

/** Parses KEY=value (optionally quoted) lines. */
export function parseEnvText(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    out[match[1]] = value;
  }
  return out;
}

export function assertLocalUrl(value, label) {
  let host;
  try {
    host = new URL(value).hostname;
  } catch {
    throw new StackError(`stack: ${label} is not a URL ("${value}"); refusing to continue.`, 2);
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new StackError(
      `stack: ${label} host "${host}" is not local (127.0.0.1 or localhost only); refusing to continue.`,
      2,
    );
  }
}

/** Runs `scripts/db-slot.sh <args>` for a slot with a minimal, explicit environment. */
export function runDbSlot(slot, args) {
  return execFileSync(join(ROOT, 'scripts/db-slot.sh'), [...args, String(slot)], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, DM_SLOT: String(slot), DM_STACK: 'full' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * The stack environment of a slot: URL, keys and mail catcher from db-slot.sh only.
 * @param {number} slot
 * @param {{ run?: (slot: number, args: string[]) => string }} [deps] injectable for tests
 */
export function loadStackEnv(slot, deps = {}) {
  const run = deps.run ?? runDbSlot;
  let text;
  try {
    text = run(slot, ['env']);
  } catch (error) {
    throw new StackError(
      `stack: could not read the environment of slot ${slot} (is the stack running? scripts/db-slot.sh up). ${error instanceof Error ? error.message.split('\n')[0] : ''}`,
      1,
    );
  }
  const values = parseEnvText(text);
  for (const key of [
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'MAIL_URL',
  ]) {
    if (!values[key]) throw new StackError(`stack: db-slot.sh env printed no ${key}.`, 1);
  }
  assertLocalUrl(values.SUPABASE_URL, 'SUPABASE_URL');
  assertLocalUrl(values.MAIL_URL, 'MAIL_URL');
  return {
    SUPABASE_URL: values.SUPABASE_URL,
    SUPABASE_ANON_KEY: values.SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: values.SUPABASE_SERVICE_ROLE_KEY,
    MAIL_URL: values.MAIL_URL,
  };
}

export function readJson(relativePath) {
  return JSON.parse(readFileSync(join(ROOT, relativePath), 'utf8'));
}

export function loadPersonaKeys() {
  return readJson('supabase/fixtures/personas.json').personas.map((p) => p.key);
}

export function loadCredentials() {
  return readJson('supabase/fixtures/e2e-credentials.json');
}

export function slotDatabaseContainer(slot) {
  return `supabase_db_dm-slot${slot}`;
}

export function databaseUrl(slot) {
  return `postgresql://postgres:postgres@127.0.0.1:${54322 + 1000 * slot}/postgres`;
}

/** Runs SQL as postgres in the slot's database container; returns the tab-free `-At` output. */
export function psql(slot, sql) {
  return execFileSync(
    'docker',
    [
      'exec',
      '-i',
      slotDatabaseContainer(slot),
      'psql',
      '-U',
      'postgres',
      '-X',
      '-q',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
  );
}

/** The V3 normalisation: GoTrue answers 500 for seeded users until these columns are blank, not NULL. */
export const NORMALISE_TOKENS_SQL = `update auth.users set
  confirmation_token = coalesce(confirmation_token, ''),
  recovery_token = coalesce(recovery_token, ''),
  email_change_token_new = coalesce(email_change_token_new, ''),
  email_change = coalesce(email_change, ''),
  email_change_token_current = coalesce(email_change_token_current, ''),
  phone_change = coalesce(phone_change, ''),
  phone_change_token = coalesce(phone_change_token, ''),
  reauthentication_token = coalesce(reauthentication_token, '');`;

export function sqlList(values) {
  return values.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(', ');
}

/** Digits only, as GoTrue stores phones. */
export function phoneDigits(phone) {
  return String(phone).replace(/^\+/, '');
}

export async function api(
  env,
  path,
  { method = 'GET', key = env.SUPABASE_ANON_KEY, token, body, headers } = {},
) {
  const response = await fetch(`${env.SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${token ?? key}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

export async function passwordSignIn(env, email, password) {
  return api(env, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });
}
