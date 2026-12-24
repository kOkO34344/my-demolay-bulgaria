/**
 * The sysadmin import script (M2d.3). Reads the eScribe CSV and the ledger CSV from local paths,
 * merges them, writes a report outside the repository and, with --apply, writes the people to the
 * production database through `service_person_import`. Logs counts, header names and paths only.
 *
 *   node scripts/people-import/index.ts --csv <path> --report-dir <dir> [--ledger <path>] ...
 *
 * It creates no account, assigns no role and sends no email (rule 10).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { createServiceClient, projectRef, readServiceEnv, type ServiceClient } from './client.ts';
import { deriveLegacyEntries, loadLegacyDues } from './legacy-dues.ts';
import { maskCell } from './mask.ts';
import { merge, parseOverrides, suggestCandidates, type MergeResult } from './merge.ts';
import { checkColumnsConfig, ImportAbort, readCsv, readTextFile } from './readCsv.ts';
import { readLedger, type ReadLedgerResult } from './readLedger.ts';
import { toRpcPerson } from './rpcPayload.ts';
import { buildReport, suggestionsCsv, writeReport } from './report.ts';
import type { ChapterCodes, ColumnsConfig } from './types.ts';

export const BATCH_SIZE = 50;
const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

export interface RunDeps {
  log: (line: string) => void;
  now: () => Date;
  env: Record<string, string | undefined>;
  repoRoot: string;
  /** Replaces the Supabase client (tests use an in-memory fake). */
  client?: ServiceClient;
  /** Asks the sysadmin to type the project reference. */
  ask?: (prompt: string) => Promise<string>;
  columns?: ColumnsConfig;
  chapterCodes?: ChapterCodes;
}

export interface RunResult {
  exitCode: number;
  merged?: MergeResult;
  ledger?: ReadLedgerResult | null;
  applied?: { created: number; updated: number; unchanged: number; skippedClaimed: number };
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

/** The nearest existing ancestor resolved through symlinks, with the rest appended. */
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

const OPTIONS = {
  csv: { type: 'string' },
  ledger: { type: 'string' },
  overrides: { type: 'string' },
  'report-dir': { type: 'string' },
  apply: { type: 'boolean', default: false },
  'actor-email': { type: 'string' },
  'confirm-production': { type: 'boolean', default: false },
  'confirm-legacy-totals': { type: 'boolean', default: false },
} as const;

export async function run(argv: string[], deps: RunDeps): Promise<RunResult> {
  const { log } = deps;
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];
  try {
    values = parseArgs({ args: argv, options: OPTIONS, strict: true }).values;
  } catch (error) {
    throw new ImportAbort('The command line is not valid', [(error as Error).message]);
  }
  const csvPath = values.csv;
  const reportDir = values['report-dir'];
  const missingArgs = [csvPath ? '' : '--csv', reportDir ? '' : '--report-dir'].filter(Boolean);
  if (missingArgs.length > 0 || !csvPath || !reportDir) {
    throw new ImportAbort('Arguments are missing', missingArgs);
  }
  if (isInside(deps.repoRoot, reportDir)) {
    throw new ImportAbort('--report-dir must be outside the repository work tree');
  }
  const apply = values.apply === true;
  let env: ReturnType<typeof readServiceEnv> | null = null;
  if (apply) {
    const missingGuards = [
      values['confirm-production'] ? '' : '--confirm-production',
      values['actor-email'] ? '' : '--actor-email',
    ].filter(Boolean);
    if (missingGuards.length > 0) {
      throw new ImportAbort('--apply needs every guard', missingGuards);
    }
    env = readServiceEnv(deps.env);
  } else if (
    values['confirm-legacy-totals'] ||
    values['actor-email'] ||
    values['confirm-production']
  ) {
    log('Dry run: the --apply guards are ignored; nothing is written to a database.');
  }

  const config =
    deps.columns ?? readJson<ColumnsConfig>(path.join(import.meta.dirname, 'columns.json'));
  const chapterCodes =
    deps.chapterCodes ??
    readJson<ChapterCodes>(path.join(import.meta.dirname, 'chapter-codes.json'));
  checkColumnsConfig(config);

  const overrides = parseOverrides(values.overrides ? readJson<unknown>(values.overrides) : null);
  const csv = readCsv(readTextFile(csvPath), config);
  const ledger = values.ledger ? readLedger(readTextFile(values.ledger), config) : null;
  log(
    `CSV: ${csv.rows.length} rows, ${csv.headerCount} headers (${csv.unmapped.length} unmapped).`,
  );
  for (const w of csv.warnings) log(`Warning: ${w}.`);
  if (csv.unmapped.length > 0)
    log(
      `Unmapped headers: ${csv.unmapped.length} (first three characters and length: ${csv.unmapped.map(maskCell).join(' | ')}). The full list is in unmapped-headers.txt of the output folder.`,
    );
  if (csv.missing.length > 0)
    log(`Mapped headers missing from the file: ${csv.missing.join(' | ')}`);
  if (ledger) log(`Ledger: ${ledger.rows.length} rows, year blocks ${ledger.years.join(', ')}.`);

  const now = deps.now();
  const merged = merge({
    csv,
    ledgerRows: ledger?.rows ?? [],
    overrides,
    config,
    chapterCodes,
    now,
  });

  // Hand-off call site 1 (M2f.6): derive the old debts; the preview goes into the report.
  // The key is the DeM ID or the import key, the same one `report.ts` prints, so a person without
  // a DeM ID keeps a key (a `LedgerImportV1` for such a row has `key.demId = null`).
  const legacyPeople = merged.people.flatMap((p) =>
    p.ledger ? [{ personKey: p.demId ?? p.importKey, ledger: p.ledger }] : [],
  );
  const legacyEntries = deriveLegacyEntries(legacyPeople);

  const baseCtx = { csv, ledger, merged, now, legacyEntries };
  const files = buildReport(baseCtx);
  if (config.ledgerNameColumn && ledger) {
    files['ledger-suggestions.csv'] = suggestionsCsv(suggestCandidates(ledger.rows, merged.people));
  }
  writeReport(reportDir, files);
  log(
    `People: ${merged.people.length} (${merged.createdFromLedger.length} created from the ledger).`,
  );
  log(
    `Asked at the first sign-in: ${merged.people.filter((p) => p.core.needs_chapter === true).length} chapter, ` +
      `${merged.people.filter((p) => p.core.needs_birth_date_confirm === true).length} birth date.`,
  );
  log(`Excluded by the overrides: ${merged.excludedIds.length}.`);
  log(`Discrepancies: ${merged.discrepancies.length}.`);
  log(
    `Unclear phones: ${merged.unclearPhones.length} in the CSV, ${ledger?.unclearPhones.length ?? 0} in the ledger.`,
  );
  if (ledger) {
    log(
      `Ledger: ${merged.unmatched.length} unmatched, ${merged.ambiguous.length} ambiguous, ` +
        `${merged.noIdUnresolved.length} without a DeM ID and not resolved by the overrides.`,
    );
  }
  log(`Report written to ${path.resolve(reportDir)} (${Object.keys(files).length} files).`);

  if (!apply || !env) {
    log('Dry run: no database was contacted.');
    return { exitCode: 0, merged, ledger };
  }

  const ref = projectRef(env.url);
  const ask = deps.ask ?? defaultAsk;
  const typed = (
    await ask(`Type the project reference (${ref.length} characters) to write to production: `)
  ).trim();
  if (ref === '' || typed !== ref) {
    throw new ImportAbort('The typed project reference does not match: nothing was written');
  }
  const client = deps.client ?? createServiceClient(env);
  const actor = await client.resolveActor(values['actor-email'] as string);
  const requestId = randomUUID();

  const totals = { created: 0, updated: 0, unchanged: 0, skippedClaimed: 0 };
  const payloads = merged.people.map((p) => toRpcPerson(p.payload));
  for (let i = 0; i < payloads.length; i += BATCH_SIZE) {
    const batch = payloads.slice(i, i + BATCH_SIZE);
    const result = (await client.rpc('service_person_import', {
      p: { people: batch },
      p_actor: actor,
      p_request_id: randomUUID(),
    })) as Record<string, unknown> | null;
    const n = (key: string) => (typeof result?.[key] === 'number' ? (result[key] as number) : 0);
    totals.created += n('created');
    totals.updated += n('updated');
    totals.unchanged += n('unchanged');
    totals.skippedClaimed += n('skippedClaimed');
    log(`Batch ${Math.floor(i / BATCH_SIZE) + 1}: ${batch.length} people sent.`);
  }
  log(
    `Applied: ${totals.created} created, ${totals.updated} updated, ${totals.unchanged} unchanged, ` +
      `${totals.skippedClaimed} claimed people kept their account-owned fields.`,
  );

  // Hand-off call site 2 (M2f.6): only with --confirm-legacy-totals.
  if (ledger && values['confirm-legacy-totals']) {
    await loadLegacyDues({
      entries: legacyEntries,
      batchId: requestId,
      actor,
      send: client.rpc,
    });
  } else if (ledger) {
    log(
      'The old debts were not loaded: review legacy-dues-preview.csv and add --confirm-legacy-totals.',
    );
  }

  writeReport(reportDir, {
    'summary.json': buildReport({ ...baseCtx, apply: totals })['summary.json'] ?? '',
  });
  return { exitCode: 0, merged, ledger, applied: totals };
}

async function defaultAsk(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

export async function main(argv: string[]): Promise<number> {
  try {
    const result = await run(argv, {
      log: (line) => console.log(line),
      now: () => new Date(),
      env: process.env,
      repoRoot: REPO_ROOT,
    });
    return result.exitCode;
  } catch (error) {
    if (error instanceof ImportAbort) {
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
