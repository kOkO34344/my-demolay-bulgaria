#!/usr/bin/env node
// Renders .db-slots/<N>/supabase/config.jsonc from the committed supabase/config.jsonc.
//   node scripts/render-slot-config.mjs <N> [--copy] [--print] [--stack full]
// Slots N = 1..11 (0 is the committed supabase/ directory itself): project_id "dm-slot<N>", 1000*N added to
// every port key (slot 11 ends at API 65321 and SMTP 65324, below 65535), analytics disabled.
// migrations/, tests/ and seeds/ are symlinked to the invoking worktree (or copied with --copy,
// which is also the fallback when DM_SLOT_COPY=1); templates/ is always copied in place (see syncTree). --print writes the config to stdout only.
// functions/ and contracts/ are copied in place too: the CLI mounts them into the edge runtime and does not follow a
// link when a function imports a file outside functions/. After an edit run `scripts/db-slot.sh sync` (it
// restarts the edge runtime; a first import of another file outside functions/ needs `down` and `up`).
// --stack full (or DM_STACK=full) adds the e2e overrides: site_url and redirect URLs on http://localhost:<5000+N>,
// every auth.rate_limit key at 1000, the test-OTP numbers of supabase/fixtures/e2e-credentials.json, and the function
// environment of supabase/functions/.env.example (fake values) with this slot's APP_ORIGINS and PAYMENTS_PROVIDER=sink.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MAX_SLOT = 11;
const RATE_LIMIT_KEYS = [
  'email_sent',
  'sms_sent',
  'anonymous_users',
  'token_refresh',
  'sign_in_sign_ups',
  'token_verifications',
  'web3',
];

/** Strips // and block comments outside strings, then trailing commas. */
function stripJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const n = text[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') {
        out += n;
        i += 1;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

const PORT_KEYS = new Set(['port', 'shadow_port', 'smtp_port', 'pop3_port', 'inspector_port']);
function shift(node, slot) {
  if (Array.isArray(node)) return node.map((n) => shift(n, slot));
  if (node && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node).map(([k, v]) => [
        k,
        PORT_KEYS.has(k) && typeof v === 'number' ? v + 1000 * slot : shift(v, slot),
      ]),
    );
  }
  return node;
}

/** The hook and function addresses GoTrue calls on this machine carry the API port, so it moves with the slot. */
function shiftHookUris(auth, slot) {
  for (const hook of Object.values(auth?.hook ?? {})) {
    if (typeof hook?.uri !== 'string') continue;
    hook.uri = hook.uri.replace(
      /^(http:\/\/(?:host\.docker\.internal|127\.0\.0\.1|localhost):)(\d+)(\/)/,
      (_, start, port, end) => `${start}${Number(port) + 1000 * slot}${end}`,
    );
  }
}

/** KEY=value lines of supabase/functions/.env.example (optionally quoted; comments skipped). */
export function functionEnv(root, slot) {
  const file = join(root, 'supabase/functions/.env.example');
  if (!existsSync(file)) return undefined;
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) out[match[1]] = match[2].trim().replace(/^"(.*)"$/, '$1');
  }
  out.APP_ORIGINS = `http://localhost:${5000 + slot},http://127.0.0.1:${5000 + slot}`;
  return out;
}

/**
 * Renders the config of one slot as an object (no file is written).
 * @param {string} root repository root (its supabase/config.jsonc is read, never written)
 * @param {number} slot 1..11
 * @param {{ stack?: string }} [options] stack 'full' adds the e2e overrides
 */
export function renderConfig(root, slot, options = {}) {
  if (!Number.isInteger(slot) || slot < 1 || slot > MAX_SLOT) {
    throw new Error(`slot must be an integer from 1 to ${MAX_SLOT}`);
  }
  const config = shift(
    JSON.parse(stripJsonc(readFileSync(join(root, 'supabase/config.jsonc'), 'utf8'))),
    slot,
  );
  config.project_id = `dm-slot${slot}`;
  config.analytics = { ...(config.analytics ?? {}), enabled: false };
  shiftHookUris(config.auth, slot);
  if (options.stack === 'full') {
    const origin = `http://localhost:${5000 + slot}`;
    const loopback = `http://127.0.0.1:${5000 + slot}`;
    const credentials = JSON.parse(
      readFileSync(join(root, 'supabase/fixtures/e2e-credentials.json'), 'utf8'),
    );
    config.auth = { ...(config.auth ?? {}) };
    config.auth.site_url = origin;
    config.auth.additional_redirect_urls = [origin, loopback];
    config.auth.rate_limit = Object.fromEntries(RATE_LIMIT_KEYS.map((key) => [key, 1000]));
    config.auth.sms = { ...(config.auth.sms ?? {}), test_otp: credentials.testOtp };
    const secrets = functionEnv(root, slot);
    // The local test stack takes card payments through the sink (the app's own return page and webhooks signed with
    // the fake STRIPE_WEBHOOK_SECRET); .env.example keeps `disabled`, the default everywhere else (M2f.7).
    if (secrets) secrets.PAYMENTS_PROVIDER = 'sink';
    if (secrets) config.edge_runtime = { ...(config.edge_runtime ?? {}), secrets };
  }
  return config;
}

/** Files that stay out of a slot copy: tests, and any real environment file. */
const skipInCopy = (name) =>
  /\.test\.ts$/.test(name) || (/^\.env/.test(name) && name !== '.env.example');

/**
 * Copies a supabase/ folder into the slot, in place: a file is rewritten only when its content changed and is never
 * replaced by a new one (the CLI bind-mounts single files, such as the mail templates in Kong, and a new inode would
 * leave the running stack with an empty mount). Files that no longer exist in the source are removed.
 */
function syncTree(source, target) {
  if (!existsSync(source)) {
    rmSync(target, { recursive: true, force: true });
    return;
  }
  mkdirSync(target, { recursive: true });
  const names = readdirSync(source).filter((name) => !skipInCopy(name));
  for (const name of readdirSync(target)) {
    if (!names.includes(name)) rmSync(join(target, name), { recursive: true, force: true });
  }
  for (const name of names) {
    const from = join(source, name);
    const to = join(target, name);
    if (statSync(from).isDirectory()) {
      syncTree(from, to);
      continue;
    }
    const content = readFileSync(from);
    if (existsSync(to) && readFileSync(to).equals(content)) continue;
    writeFileSync(to, content);
  }
}

/** Writes .db-slots/<slot>/supabase and links (or copies) migrations, tests and seeds; the rest is copied. */
export function writeSlot(root, slot, config, { copy = false } = {}) {
  const dir = join(root, '.db-slots', String(slot), 'supabase');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.jsonc'), `${JSON.stringify(config, null, 2)}\n`);
  for (const name of ['migrations', 'tests', 'seeds']) {
    const target = join(dir, name);
    rmSync(target, { recursive: true, force: true });
    const source = join(root, 'supabase', name);
    if (!existsSync(source)) continue;
    if (copy) cpSync(source, target, { recursive: true });
    else symlinkSync(source, target, 'dir');
  }
  for (const name of ['templates', 'functions', 'contracts']) {
    syncTree(join(root, 'supabase', name), join(dir, name));
  }
  return dir;
}

function main() {
  const argv = process.argv.slice(2);
  const slot = Number(argv[0]);
  const copy = argv.includes('--copy') || process.env.DM_SLOT_COPY === '1';
  const printOnly = argv.includes('--print');
  const flag = argv.indexOf('--stack');
  const stack = flag >= 0 ? argv[flag + 1] : process.env.DM_STACK;
  if (!Number.isInteger(slot) || slot < 1 || slot > MAX_SLOT) {
    console.error(
      `usage: render-slot-config.mjs <N>=1..${MAX_SLOT} [--copy] [--print] [--stack full]`,
    );
    process.exit(2);
  }
  const config = renderConfig(scriptRoot, slot, { stack });
  if (printOnly) {
    process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
    return;
  }
  console.log(writeSlot(scriptRoot, slot, config, { copy }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
