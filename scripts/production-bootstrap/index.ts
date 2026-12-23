/**
 * Production bootstrap. Production is migrated without seeds, so it starts with no member, no system administrator
 * and only the three hidden placeholder chapters. Two subcommands close that gap (docs/PRODUCTION-RUNBOOK.md):
 *
 *   node scripts/production-bootstrap/index.ts admin --email <e> --first-name <n> --last-name <n>
 *        [--create-user] [--apply --confirm-project <ref>]
 *   node scripts/production-bootstrap/index.ts chapters --file <private json outside the repo> --actor-email <e>
 *        [--apply --confirm-project <ref>]
 *
 * Both are dry runs by default and then contact nothing. `--apply` reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
 * from the environment only and needs `--confirm-project` to equal the first label of the URL host. The script logs
 * counts and ids, and an email only in masked form. It never sees or sets a password.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { parseChaptersFile, type ChapterEntry } from './chapters.ts';
import {
  BootstrapAbort,
  createBootstrapClient,
  maskEmail,
  projectRef,
  readServiceEnv,
  type BootstrapClient,
} from './client.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RunDeps {
  log: (line: string) => void;
  env: Record<string, string | undefined>;
  repoRoot: string;
  /** Replaces the Supabase client (tests use an in-memory fake). */
  client?: BootstrapClient;
}

export interface RunResult {
  exitCode: number;
  userId?: string;
  chapters?: { created: number; mapped: number; unchanged: number };
}

const OPTIONS = {
  email: { type: 'string' },
  'first-name': { type: 'string' },
  'last-name': { type: 'string' },
  'create-user': { type: 'boolean', default: false },
  file: { type: 'string' },
  'actor-email': { type: 'string' },
  apply: { type: 'boolean', default: false },
  'confirm-project': { type: 'string' },
} as const;

function resolveReal(target: string): string {
  const abs = path.resolve(target);
  let probe = abs;
  const rest: string[] = [];
  while (!existsSync(probe)) {
    rest.unshift(path.basename(probe));
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  return path.join(realpathSync(probe), ...rest);
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(resolveReal(root), resolveReal(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function requireOptions(values: Record<string, unknown>, names: string[]): void {
  const missing = names.filter((n) => !values[n]).map((n) => `--${n}`);
  if (missing.length > 0) throw new BootstrapAbort('Arguments are missing', missing);
}

/** The apply guards: the environment, then the project reference typed on the command line. */
function applyEnv(values: { 'confirm-project'?: string }, deps: RunDeps) {
  if (!values['confirm-project'])
    throw new BootstrapAbort('--apply needs every guard', ['--confirm-project']);
  const env = readServiceEnv(deps.env);
  if (projectRef(env.url) !== values['confirm-project']) {
    throw new BootstrapAbort(
      '--confirm-project does not match the project in SUPABASE_URL: nothing was written',
    );
  }
  return env;
}

async function runAdmin(values: ParsedValues, deps: RunDeps): Promise<RunResult> {
  const { log } = deps;
  requireOptions(values, ['email', 'first-name', 'last-name']);
  const email = (values.email as string).trim();
  if (!EMAIL.test(email)) throw new BootstrapAbort('--email is not an email address');
  const first = (values['first-name'] as string).trim();
  const last = (values['last-name'] as string).trim();
  if (first.length < 1 || first.length > 80 || last.length < 1 || last.length > 80) {
    throw new BootstrapAbort('The names must be 1 to 80 characters');
  }
  log(`Admin: ${maskEmail(email)}, names ${first.length} and ${last.length} characters.`);
  if (values.apply !== true) {
    log(
      values['create-user']
        ? 'Dry run: the account would be created without a password if it does not exist. No database was contacted.'
        : 'Dry run: no database was contacted.',
    );
    return { exitCode: 0 };
  }
  const env = applyEnv(values, deps);
  const client = deps.client ?? createBootstrapClient(env);
  let userId = await client.findUserByEmail(email);
  if (userId === null) {
    if (values['create-user'] !== true) {
      throw new BootstrapAbort(
        'No account matches that email. Ask the person to sign in once, or add --create-user',
      );
    }
    userId = await client.createUser(email);
    log(
      `Account created without a password: ${userId}. The person sets one with "Forgot password".`,
    );
  } else {
    log(`Account found: ${userId}.`);
  }
  try {
    await client.rpc('service_bootstrap_first_admin', {
      p_user_id: userId,
      p_first_name: first,
      p_last_name: last,
      p_request_id: randomUUID(),
    });
  } catch (error) {
    if (error instanceof BootstrapAbort && error.dbCode === 'PT409') {
      throw new BootstrapAbort(
        'A system administrator already exists, or this account already has a member row: nothing was written',
        [error.dbCode],
      );
    }
    throw error;
  }
  log(`First system administrator set up: ${userId}.`);
  return { exitCode: 0, userId };
}

function readChapters(values: ParsedValues, deps: RunDeps): ChapterEntry[] {
  requireOptions(values, ['file']);
  const file = values.file as string;
  if (values.apply === true && isInside(deps.repoRoot, file)) {
    throw new BootstrapAbort('--file must be outside the repository work tree when applying');
  }
  if (!existsSync(file)) throw new BootstrapAbort('The chapters file does not exist');
  return parseChaptersFile(readFileSync(file, 'utf8'));
}

async function runChapters(values: ParsedValues, deps: RunDeps): Promise<RunResult> {
  const { log } = deps;
  if (values.apply === true) requireOptions(values, ['actor-email']);
  const entries = readChapters(values, deps);
  log(
    `Chapters file: ${entries.length} of 5 chapters, slugs ${entries.map((e) => e.slug).join(', ')}.`,
  );
  if (values.apply !== true) {
    log('Dry run: no database was contacted.');
    return { exitCode: 0 };
  }
  const env = applyEnv(values, deps);
  const client = deps.client ?? createBootstrapClient(env);
  const actorEmail = (values['actor-email'] as string).trim();
  const actor = await client.findUserByEmail(actorEmail);
  if (actor === null) throw new BootstrapAbort('The actor email matches no account');
  log(`Actor: ${maskEmail(actorEmail)} (${actor}).`);
  const totals = { created: 0, mapped: 0, unchanged: 0 };
  for (const entry of entries) {
    const result = (await client.rpc('service_chapter_create', {
      p_actor: actor,
      p_input: entry.input,
      p_code: entry.code,
      p_request_id: randomUUID(),
    })) as { chapterId?: string; created?: boolean; mapped?: boolean } | null;
    if (result?.created === true) totals.created += 1;
    else if (result?.mapped === true) totals.mapped += 1;
    else totals.unchanged += 1;
    log(
      `${entry.slug} (${entry.code}): ${result?.created ? 'created' : 'existing'}, ` +
        `${result?.mapped ? 'code mapped' : 'code already mapped'}, ${result?.chapterId ?? 'no id'}.`,
    );
  }
  log(
    `Applied: ${totals.created} created, ${totals.mapped} existing chapters got their code, ${totals.unchanged} unchanged.`,
  );
  return { exitCode: 0, chapters: totals };
}

type ParsedValues = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];

export async function run(argv: string[], deps: RunDeps): Promise<RunResult> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    throw new BootstrapAbort('The command line is not valid', [(error as Error).message]);
  }
  const [command, ...extra] = parsed.positionals;
  if (extra.length > 0) throw new BootstrapAbort('Too many arguments');
  if (command === 'admin') return runAdmin(parsed.values, deps);
  if (command === 'chapters') return runChapters(parsed.values, deps);
  throw new BootstrapAbort('The first argument must be admin or chapters');
}

export async function main(argv: string[]): Promise<number> {
  try {
    const result = await run(argv, {
      log: (line) => console.log(line),
      env: process.env,
      repoRoot: REPO_ROOT,
    });
    return result.exitCode;
  } catch (error) {
    if (error instanceof BootstrapAbort) {
      console.error(`Aborted: ${error.message}`);
      for (const detail of error.details) console.error(`  ${detail}`);
      return 1;
    }
    console.error(`Failed: ${(error as Error).name}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
