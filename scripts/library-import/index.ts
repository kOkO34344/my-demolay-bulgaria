/**
 * Library import. Reads a manifest (CSV or JSON) and a folder of documents and, with --apply, uploads each file to
 * the private `resources` bucket and writes its row through `service_resource_import`. Imported resources are national.
 *
 *   node scripts/library-import/index.ts --manifest <file> --files-dir <dir> [--dry-run]
 *   node scripts/library-import/index.ts --manifest <file> --files-dir <dir> --apply \
 *        --actor-email <sysadmin> --confirm-project <ref>
 *
 * The default is the dry run: it validates the manifest, reads every file (to size and fingerprint it), prints the plan
 * (counts, then per row the key, the title and the target path; never file content) and contacts nothing. --apply
 * reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment only. It is idempotent on `import_key`: a row
 * with the same key and the same content is left alone, a changed row is updated, nothing is duplicated.
 *
 * Safety guard: a file whose path (as listed, or after resolving links) holds a folder named `4-ritual-restricted` or
 * `5-personal-data`, in any letter case, is refused before it is read, even when the manifest lists it. The same
 * goes for --files-dir itself.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { createLibraryClient, projectRef, readServiceEnv, type LibraryClient } from './client.ts';
import { hasBlockedFolder, ImportAbort, parseManifest, planFile, toPayload } from './parse.ts';
import { FILE_TYPES, LIMITS, type PlannedRow, type Problem } from './types.ts';

export interface RunDeps {
  log: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Replaces the Supabase client (tests use an in-memory fake). */
  client?: LibraryClient;
}

export interface Counts {
  rows: number;
  valid: number;
  planned: number;
  problems: number;
  bytes: number;
  byCategory: Record<string, number>;
}

export interface RunResult {
  exitCode: number;
  counts: Counts;
  problems: Problem[];
  plan: PlannedRow[];
  applied?: {
    created: number;
    updated: number;
    unchanged: number;
    uploaded: number;
    reused: number;
  };
}

const OPTIONS = {
  manifest: { type: 'string' },
  'files-dir': { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  apply: { type: 'boolean', default: false },
  'actor-email': { type: 'string' },
  'confirm-project': { type: 'string' },
} as const;

async function digest(file: string): Promise<{ sha256: string; head: Buffer }> {
  const hash = createHash('sha256');
  let head = Buffer.alloc(0);
  for await (const chunk of createReadStream(file) as AsyncIterable<Buffer>) {
    if (head.length < 16) head = Buffer.concat([head, chunk]).subarray(0, 16);
    hash.update(chunk);
  }
  return { sha256: hash.digest('hex'), head };
}

function titleOf(row: PlannedRow): string {
  return row.titleBg !== '' ? row.titleBg : row.titleEn;
}

export async function run(argv: string[], deps: RunDeps): Promise<RunResult> {
  const { log } = deps;
  let values: ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>['values'];
  try {
    values = parseArgs({ args: argv, options: OPTIONS, strict: true }).values;
  } catch (error) {
    throw new ImportAbort('The command line is not valid', [(error as Error).message]);
  }
  const apply = values.apply === true;
  if (apply && values['dry-run']) throw new ImportAbort('--apply and --dry-run exclude each other');
  const missingArgs = [
    values.manifest ? '' : '--manifest',
    values['files-dir'] ? '' : '--files-dir',
  ].filter(Boolean);
  if (missingArgs.length > 0) throw new ImportAbort('Arguments are missing', missingArgs);
  if (apply) {
    const missing = [
      values['actor-email'] ? '' : '--actor-email',
      values['confirm-project'] ? '' : '--confirm-project',
    ].filter(Boolean);
    if (missing.length > 0) throw new ImportAbort('--apply needs every guard', missing);
  }

  const filesDir = path.resolve(values['files-dir'] as string);
  let realDir: string;
  try {
    realDir = await realpath(filesDir);
  } catch {
    throw new ImportAbort('--files-dir does not exist');
  }
  if (hasBlockedFolder(filesDir) || hasBlockedFolder(realDir))
    throw new ImportAbort('--files-dir is inside a restricted folder: nothing was read');

  const manifestFile = values.manifest as string;
  const format = manifestFile.toLowerCase().endsWith('.json') ? 'json' : 'csv';
  const parsed = parseManifest(readFileSync(manifestFile, 'utf8'), format);
  const problems = [...parsed.problems];

  const plan: PlannedRow[] = [];
  for (const row of parsed.rows) {
    const result = await planFile(realDir, row, digest);
    if ('problem' in result) problems.push(result.problem);
    else plan.push(result.plan);
  }
  problems.sort((a, b) => a.row - b.row);

  const byCategory: Record<string, number> = {};
  for (const r of plan) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
  const counts: Counts = {
    rows: parsed.total,
    valid: parsed.rows.length,
    planned: plan.length,
    problems: problems.length,
    bytes: plan.reduce((sum, r) => sum + r.size, 0),
    byCategory,
  };

  log(
    `Manifest: ${counts.rows} rows, ${counts.valid} valid, ${counts.planned} with a readable file.`,
  );
  log(`Total size: ${counts.bytes} bytes.`);
  log(
    `Categories: ${
      Object.entries(byCategory)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ') || 'none'
    }.`,
  );
  log(`Problems: ${problems.length}.`);
  for (const p of problems) log(`  row ${p.row}: ${p.code}${p.field ? ` (${p.field})` : ''}`);
  log('Plan (key | title | target path):');
  for (const r of plan) log(`  ${r.importKey} | ${titleOf(r)} | ${r.path}`);

  if (!apply) {
    log('Dry run: no network call was made and nothing was written.');
    return { exitCode: problems.length === 0 ? 0 : 1, counts, problems, plan };
  }
  if (problems.length > 0)
    throw new ImportAbort('Fix the problems before --apply: nothing was written');

  const env = readServiceEnv(deps.env);
  if (projectRef(env.url) !== values['confirm-project']) {
    throw new ImportAbort(
      '--confirm-project does not match the project in SUPABASE_URL: nothing was written',
    );
  }
  const client = deps.client ?? createLibraryClient(env);
  const actor = await client.resolveActor(values['actor-email'] as string);

  const totals = { created: 0, updated: 0, unchanged: 0, uploaded: 0, reused: 0 };
  for (let i = 0; i < plan.length; i += LIMITS.batch) {
    const batch = plan.slice(i, i + LIMITS.batch);
    for (const row of batch) {
      // The path holds the digest of the bytes: an object that is already there is the same file.
      if (await client.exists(row.path)) {
        totals.reused += 1;
        continue;
      }
      const bytes = await readFile(path.resolve(realDir, row.file));
      await client.upload(row.path, bytes, FILE_TYPES[row.fileType].mime);
      totals.uploaded += 1;
    }
    const result = (await client.rpc('service_resource_import', {
      p: { resources: batch.map(toPayload) },
      p_actor: actor,
    })) as Record<string, unknown> | null;
    const n = (key: string) => (typeof result?.[key] === 'number' ? (result[key] as number) : 0);
    totals.created += n('created');
    totals.updated += n('updated');
    totals.unchanged += n('unchanged');
  }
  log(
    `Applied: ${totals.created} created, ${totals.updated} updated, ${totals.unchanged} unchanged, ` +
      `${totals.uploaded} files uploaded, ${totals.reused} already in storage.`,
  );
  return { exitCode: 0, counts, problems, plan, applied: totals };
}

export async function main(argv: string[]): Promise<number> {
  try {
    const result = await run(argv, { log: (line) => console.log(line), env: process.env });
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
