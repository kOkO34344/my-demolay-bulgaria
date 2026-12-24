#!/usr/bin/env node
// The subcommands behind scripts/staging.sh (docs/STAGING.md). Secrets come from .env.staging.local (or
// the environment of the workflow), are never printed, and are never put on a command line.
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  ENV_FILE,
  FUNCTION_ENV,
  GENERATED_SECRETS,
  ROOT,
  StagingError,
  assertStagingProject,
  consoleIo,
  databaseUrl,
  exec,
  linkedRef,
  loadStagingEnv,
  managementApi,
  need,
  projectKeys,
  redactor,
  runAsScript,
  runSql,
  writeEnvValues,
} from './lib/staging.mjs';
import { appOrigins, main as authConfig, parseJsonc } from './staging-auth-config.mjs';
import {
  assertPasswordsAvailable,
  main as setPersonas,
  personaKeys,
  readPasswords,
  writePersonasFile,
} from './staging-personas.mjs';
import { main as urlsCheck } from './staging-urls-check.mjs';

export const SUBCOMMANDS = [
  'check',
  'link',
  'apply',
  'functions',
  'secrets',
  'auth-config',
  'schedules',
  'gate',
  'status',
];

const USAGE = `usage: scripts/staging.sh <${SUBCOMMANDS.join('|')}> [options]
  check                          what is present and what is missing
  link                           link the CLI to the staging project
  apply [--confirm <ref>] [--rotate]
                                 rebuild the database (migrations and fictional seeds)
  functions                      deploy the edge functions
  secrets [--generate]           send the function settings; --generate creates the random ones
  auth-config [--dry-run]        apply the auth settings
  schedules [--dry-run]          create the cron jobs
  gate                           run the staging gate and the address check
  status                         what is deployed`;

function options(argv, allowed) {
  const found = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    if (!(name in allowed)) throw new StagingError(USAGE);
    if (allowed[name] === 'value') {
      found[name] = argv[i + 1];
      if (found[name] === undefined) throw new StagingError(USAGE);
      i += 1;
    } else found[name] = true;
  }
  return found;
}

/** A placeholder, so that the CLI can read config.jsonc when the hook secrets are not there. */
const PLACEHOLDER_HOOK = `v1,whsec_${Buffer.from('not-used-by-this-command').toString('base64')}`;

function cliEnv(context) {
  const { env, values } = context;
  return {
    ...env,
    SUPABASE_ACCESS_TOKEN: values.SUPABASE_ACCESS_TOKEN,
    SUPABASE_DB_PASSWORD: values.SUPABASE_DB_PASSWORD,
    SEND_EMAIL_HOOK_SECRET: values.SEND_EMAIL_HOOK_SECRET || PLACEHOLDER_HOOK,
    SEND_SMS_HOOK_SECRET: values.SEND_SMS_HOOK_SECRET || PLACEHOLDER_HOOK,
  };
}

/** Runs a program, prints its output with every secret masked and returns its exit code. */
function show(context, command, args, env = context.env) {
  const result = exec(command, args, { cwd: context.root, env });
  const clean = redactor(context.values);
  if (result.stdout) context.io.out(clean(result.stdout.trimEnd()));
  if (result.stderr) context.io.err(clean(result.stderr.trimEnd()));
  return result;
}

function supabase(context, args) {
  return show(context, 'supabase', args, cliEnv(context));
}

function mustRun(result, what) {
  if (result.status !== 0) throw new StagingError(`${what} failed (exit ${result.status}).`);
  return result;
}

// ---- check ---------------------------------------------------------------------------------------

async function check(context) {
  const { values, root, io } = context;
  let ok = true;
  const report = (present, label, required = true) => {
    io.out(`${present ? 'OK     ' : required ? 'MISSING' : 'absent '} ${label}`);
    if (!present && required) ok = false;
  };
  report(existsSync(join(root, ENV_FILE)), `${ENV_FILE} (or the environment)`, false);
  report(Boolean(values.STAGING_PROJECT_REF), 'STAGING_PROJECT_REF');
  if (values.STAGING_PROJECT_REF) assertStagingProject(values, { root, requireLink: false });
  report(Boolean(values.SUPABASE_ACCESS_TOKEN), 'SUPABASE_ACCESS_TOKEN');
  report(Boolean(values.SUPABASE_DB_PASSWORD), 'SUPABASE_DB_PASSWORD');
  report(exec('supabase', ['--version'], { env: context.env }).status === 0, 'supabase CLI');
  report(
    exec('psql', ['--version'], { env: context.env }).status === 0,
    'psql (needed by schedules; brew install libpq)',
    false,
  );
  for (const name of [...GENERATED_SECRETS, 'APP_ORIGINS']) {
    report(Boolean(values[name]), name, false);
  }
  const linked = linkedRef(root);
  if (linked && linked !== values.STAGING_PROJECT_REF) {
    report(false, 'the linked project is not STAGING_PROJECT_REF (run: scripts/staging.sh link)');
  } else {
    report(Boolean(linked), 'linked project (scripts/staging.sh link)', false);
  }
  if (linked && linked === values.STAGING_PROJECT_REF && values.SUPABASE_DB_PASSWORD) {
    try {
      await context.sql('select 1');
      report(true, 'database connection through the session pooler');
    } catch (error) {
      report(false, `database connection (${redactor(values)(error.message)})`);
      io.out('        Fallback: run SQL in the dashboard SQL editor (see docs/STAGING.md).');
    }
  }
  return ok ? 0 : 1;
}

// ---- link and apply ------------------------------------------------------------------------------

function link(context) {
  const ref = assertStagingProject(context.values, { root: context.root, requireLink: false });
  need(context.values, 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD');
  mustRun(supabase(context, ['link', '--project-ref', ref]), 'supabase link');
  if (linkedRef(context.root) !== ref) {
    throw new StagingError('supabase link did not link the staging project.');
  }
  return 0;
}

export function localVersions(root) {
  return readdirSync(join(root, 'supabase/migrations'))
    .map((name) => /^(\d{14})_.*\.sql$/.exec(name)?.[1])
    .filter(Boolean)
    .sort();
}

/** The `local | remote | time` table of `supabase migration list`. */
export function parseMigrationList(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const cells = line.split(/[|│]/).map((cell) => cell.trim().replace(/`/g, ''));
    if (cells.length < 2) continue;
    // A bordered table starts with a bar; an empty first column of a plain one with spaces.
    const [local, remote] = line.startsWith('|') ? cells.slice(1, 3) : cells.slice(0, 2);
    const version = (cell) => (/^\d{14}$/.test(cell ?? '') ? cell : '');
    if (version(local) || version(remote)) {
      rows.push({ local: version(local), remote: version(remote) });
    }
  }
  return rows;
}

function compareMigrations(context) {
  const result = mustRun(supabase(context, ['migration', 'list', '--linked']), 'migration list');
  const remote = new Set(parseMigrationList(result.stdout).map((row) => row.remote));
  remote.delete('');
  const local = localVersions(context.root);
  const missing = local.filter((v) => !remote.has(v));
  const extra = [...remote].filter((v) => !local.includes(v));
  if (missing.length > 0 || extra.length > 0) {
    throw new StagingError(
      `The remote migrations differ from the local files (missing: ${missing.join(', ') || 'none'}; unexpected: ${extra.join(', ') || 'none'}).`,
    );
  }
  context.io.out(`apply: ${local.length} migrations on staging match the local files.`);
}

async function apply(context, argv) {
  const found = options(argv, { '--confirm': 'value', '--rotate': 'flag' });
  const { values, root, env, io } = context;
  const ref = assertStagingProject(values, { root });
  need(values, 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD');

  const status = exec('git', ['status', '--porcelain'], { cwd: root, env });
  if (status.status !== 0 || status.stdout.trim() !== '') {
    throw new StagingError('apply needs a clean tree (commit or remove your changes first).');
  }
  mustRun(show(context, 'bash', ['scripts/check-migrations.sh', '--lint']), 'check-migrations');
  mustRun(show(context, 'npm', ['run', 'db:gen:check']), 'db:gen:check');
  // Before anything is destroyed: the workflow cannot invent passwords afterwards.
  assertPasswordsAvailable(values, env, personaKeys(root));
  if (env.CI && found['--rotate']) throw new StagingError('--rotate cannot be used in a workflow.');

  let confirmation = found['--confirm'];
  if (confirmation === undefined) {
    io.out('This DELETES everything in the staging database and loads it again.');
    confirmation = await context.prompt('Type the project reference to go on: ');
  }
  if (confirmation.trim() !== ref) {
    throw new StagingError('The project reference does not match; nothing was changed.');
  }

  mustRun(supabase(context, ['db', 'reset', '--linked', '--yes']), 'supabase db reset');
  compareMigrations(context);
  const code = await context.personas(found['--rotate'] ? ['--rotate'] : [], {
    root,
    env,
    io,
    fetch: context.fetch,
  });
  if (code !== 0) {
    throw new StagingError('The persona passwords failed; do not hand out staging.');
  }
  io.out('apply: done. Everything testers had entered is gone.');
  io.out('Next: scripts/staging.sh functions, then scripts/staging.sh schedules.');
  return 0;
}

// ---- functions, secrets, auth-config, schedules --------------------------------------------------

export function functionNames(root, dmEnv) {
  const config = parseJsonc(readFileSync(join(root, 'supabase/config.jsonc'), 'utf8'));
  return Object.keys(config.functions).filter(
    (name) => !(dmEnv === 'production' && name === 'dev-sink'),
  );
}

function functions(context, argv) {
  options(argv, {});
  const { values, root, io } = context;
  assertStagingProject(values, { root });
  need(values, 'SUPABASE_ACCESS_TOKEN');
  const names = functionNames(root, values.DM_ENV ?? 'staging');
  // Every function checks its caller itself; the flag is explicit in case config.jsonc is not read.
  // So is the import map: the server bundler does not take it from config.jsonc and then cannot resolve `zod`.
  const args = ['functions', 'deploy', ...names, '--no-verify-jwt'];
  args.push('--import-map', 'supabase/functions/deno.json');
  io.out(`functions: deploying ${names.join(', ')}`);
  if (supabase(context, [...args, '--use-api']).status !== 0) {
    io.err('functions: bundling on the server failed; trying with Docker (it must be running).');
    mustRun(supabase(context, args), 'supabase functions deploy');
  }
  io.out(`functions: ${names.length} deployed.`);
  return 0;
}

export function generateSecret(name) {
  if (name.endsWith('_HOOK_SECRET')) return `v1,whsec_${randomBytes(32).toString('base64')}`;
  return randomBytes(32).toString('base64url');
}

/** The settings to send, with the defaults and refusals of a staging project. */
export function functionSettings(values) {
  const settings = {
    DM_ENV: 'staging',
    EMAIL_PROVIDER: 'sink',
    SMS_PROVIDER: 'sink',
    ...Object.fromEntries(FUNCTION_ENV.filter((name) => values[name]).map((n) => [n, values[n]])),
  };
  if (settings.DM_ENV !== 'staging') {
    throw new StagingError('DM_ENV of the staging project must be staging.');
  }
  appOrigins(values);
  const real = settings.EMAIL_PROVIDER !== 'sink' || settings.SMS_PROVIDER !== 'sink';
  if (real && !settings.STAGING_MAIL_ALLOWLIST) {
    throw new StagingError(
      'A real provider on staging needs STAGING_MAIL_ALLOWLIST (only listed testers get messages).',
    );
  }
  return settings;
}

async function secrets(context, argv) {
  const found = options(argv, { '--generate': 'flag' });
  const { values, root, env, io } = context;
  const ref = assertStagingProject(values, { root });
  need(values, 'SUPABASE_ACCESS_TOKEN');
  let settings;
  if (found['--generate']) {
    if (env.CI) {
      throw new StagingError('--generate needs your machine: nobody could read the values here.');
    }
    const created = Object.fromEntries(
      GENERATED_SECRETS.filter((name) => !values[name]).map((name) => [name, generateSecret(name)]),
    );
    // Saved first, so that a failed call does not lose them.
    if (Object.keys(created).length > 0) writeEnvValues(created, { root });
    Object.assign(values, created);
    settings = Object.fromEntries(GENERATED_SECRETS.map((name) => [name, values[name]]));
    io.out(
      `secrets: ${Object.keys(created).length} new values written to ${ENV_FILE}; copy them into your password manager.`,
    );
  } else {
    settings = functionSettings(values);
  }
  await managementApi(values, `/v1/projects/${ref}/secrets`, {
    method: 'POST',
    body: Object.entries(settings).map(([name, value]) => ({ name, value })),
    fetch: context.fetch,
  });
  io.out(`secrets: set ${Object.keys(settings).join(', ')}.`);
  return 0;
}

function authConfigCommand(context, argv) {
  return authConfig(argv, {
    root: context.root,
    env: context.env,
    io: context.io,
    fetch: context.fetch,
  });
}

function schedules(context, argv) {
  const found = options(argv, { '--dry-run': 'flag' });
  const { values, root, env } = context;
  const ref = assertStagingProject(values, { root });
  const childEnv = { ...env, SCHEDULE_PROJECT_URL: `https://${ref}.supabase.co` };
  if (!found['--dry-run']) {
    need(values, 'SCHEDULER_KEY', 'SUPABASE_DB_PASSWORD');
    childEnv.SCHEDULE_DB_URL = databaseUrl(values, ref, { root });
    childEnv.SCHEDULER_KEY = values.SCHEDULER_KEY;
  }
  delete childEnv.CRON_SECRET;
  const args = ['scripts/apply-schedules.sh', ...(found['--dry-run'] ? ['--dry-run'] : [])];
  return show(context, 'bash', args, childEnv).status;
}

// ---- gate and status -----------------------------------------------------------------------------

/** Runs the gate, printing each line as it comes with every GATE_ value and key masked. */
function runGate(context, env, clean) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, ['scripts/staging-gate.mjs'], { cwd: context.root, env });
    const pipe = (stream, write) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) write(clean(line));
      });
      stream.on('end', () => rest && write(clean(rest)));
    };
    pipe(child.stdout, context.io.out);
    pipe(child.stderr, context.io.err);
    child.on('error', fail);
    child.on('close', (code) => done(code ?? 1));
  });
}

async function gate(context, argv) {
  options(argv, {});
  const { values, root, env, io } = context;
  const ref = assertStagingProject(values, { root });
  need(values, 'SINK_VIEW_TOKEN', 'CRON_SECRET', 'PERSONA_PASSWORDS', 'APP_ORIGINS');
  const origins = appOrigins(values);
  const passwords = readPasswords(values);
  const keys = await projectKeys(values, ref, { fetch: context.fetch });
  const gateValues = {
    GATE_SUPABASE_URL: `https://${ref}.supabase.co`,
    GATE_PUBLISHABLE_KEY: keys.publishable,
    GATE_SERVICE_KEY: keys.service,
    GATE_FUNCTIONS_URL: `https://${ref}.supabase.co/functions/v1`,
    GATE_APP_ORIGINS: origins.join(','),
    GATE_SINK_TOKEN: values.SINK_VIEW_TOKEN,
    GATE_CRON_KEY: values.CRON_SECRET,
    GATE_PERSONA_PASSWORDS_FILE: writePersonasFile(root, passwords),
  };
  const childEnv = { ...env, ...gateValues };
  for (const name of ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'FUNCTION_SECRETS']) {
    delete childEnv[name];
  }
  delete childEnv.PERSONA_PASSWORDS;
  const clean = redactor(values, [
    ...Object.values(gateValues),
    ...Object.values(passwords).map((p) => p.password),
  ]);
  const gateCode = await runGate(context, childEnv, clean);
  const urlCode = await urlsCheck([values.STAGING_URL || origins[0]], {
    io: context.io,
    root,
    fetch: context.fetch,
  });
  io.out(`gate: ${gateCode === 0 && urlCode === 0 ? 'PASS' : 'FAIL'}`);
  return gateCode || urlCode;
}

async function status(context, argv) {
  options(argv, {});
  const { values, root, io } = context;
  const ref = assertStagingProject(values, { root });
  const deployed = await managementApi(values, `/v1/projects/${ref}/functions`, {
    fetch: context.fetch,
  });
  const set = await managementApi(values, `/v1/projects/${ref}/secrets`, { fetch: context.fetch });
  io.out(`functions: ${deployed.map((f) => f.slug).join(', ') || 'none'}`);
  // Names only: the values are never read into the output.
  io.out(`secrets:   ${set.map((s) => s.name).join(', ') || 'none'}`);
  supabase(context, ['migration', 'list', '--linked']);
  io.out(
    'Backups: the Free plan has none. Staging holds only fictional data and is rebuilt by apply.',
  );
  return 0;
}

// ---- entry ---------------------------------------------------------------------------------------

async function ask(question) {
  if (!process.stdin.isTTY) {
    throw new StagingError('No terminal to type in: pass --confirm <project reference>.');
  }
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

export async function main(argv, deps = {}) {
  const [command, ...rest] = argv;
  const io = deps.io ?? consoleIo;
  if (command === undefined || command === '--help' || command === '-h') {
    io.out(USAGE);
    return command === undefined ? 2 : 0;
  }
  if (!SUBCOMMANDS.includes(command)) throw new StagingError(USAGE);
  const root = deps.root ?? ROOT;
  const env = deps.env ?? process.env;
  const values = loadStagingEnv({ root, env });
  const context = {
    root,
    env,
    io,
    values,
    fetch: deps.fetch,
    prompt: deps.prompt ?? ask,
    personas: deps.personas ?? setPersonas,
    sql:
      deps.sql ??
      ((text) => runSql(values, assertStagingProject(values, { root }), text, { root })),
  };
  const handlers = {
    check,
    link,
    apply,
    functions,
    secrets,
    'auth-config': authConfigCommand,
    schedules,
    gate,
    status,
  };
  return handlers[command](context, rest);
}

runAsScript(import.meta.url, main);
