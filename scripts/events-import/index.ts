/**
 * Past-events import (owner decision 2026-12-23). Reads the old-app CSV from a local path and, with --apply, writes the
 * events and their photos through `service_event_import` and the private event-images bucket.
 *
 *   node scripts/events-import/index.ts --csv <file> [--photos-dir <dir>] [--dry-run]
 *   node scripts/events-import/index.ts --csv <file> --photos-dir <dir> --apply --actor-email <sysadmin> \
 *        --organizer-user-id <member uuid> --confirm-project <ref>
 *
 * The default is the dry run: it parses, validates and maps the chapter codes, checks the photo files when --photos-dir is
 * given, prints counts and problems (row numbers and field names, never a cell) and contacts nothing. --apply reads
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from the environment only. Real data never enters the repository.
 *
 * `restricted` (column `restricted`, value `yes`) means participants only: the event hides its participants and its
 * summary from readers, not the event itself. A restricted row may therefore list no photos; the importer reports
 * `restricted_with_photos` and blocks --apply until the photos cell is empty.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { createEventsClient, projectRef, readServiceEnv, type EventsClient } from './client.ts';
import { isReadableImage, readUnder, toJpegUnderLimit } from './images.ts';
import {
  eventIdFor,
  ImportAbort,
  parseEvents,
  photoPath,
  toPayload,
  type ChapterCodeBook,
} from './parse.ts';
import type { PastEventRow, Problem } from './types.ts';

export const BATCH_SIZE = 25;

export interface RunDeps {
  log: (line: string) => void;
  env: Record<string, string | undefined>;
  /** Replaces the Supabase client (tests use an in-memory fake). */
  client?: EventsClient;
  chapterCodes?: ChapterCodeBook;
}

export interface Counts {
  rows: number;
  valid: number;
  problems: number;
  national: number;
  chapter: number;
  monthPrecision: number;
  restricted: number;
  photoRefs: number;
  images: number;
  skippedNonImages: number;
}

export interface RunResult {
  exitCode: number;
  counts: Counts;
  problems: Problem[];
  applied?: { created: number; updated: number; unchanged: number; uploaded: number };
}

const OPTIONS = {
  csv: { type: 'string' },
  'photos-dir': { type: 'string' },
  'dry-run': { type: 'boolean', default: false },
  apply: { type: 'boolean', default: false },
  'actor-email': { type: 'string' },
  'organizer-user-id': { type: 'string' },
  'confirm-project': { type: 'string' },
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readChapterCodes(): ChapterCodeBook {
  return JSON.parse(
    readFileSync(path.join(import.meta.dirname, '../people-import/chapter-codes.json'), 'utf8'),
  ) as ChapterCodeBook;
}

function summarise(rows: PastEventRow[], total: number, problems: Problem[]): Counts {
  const refs = rows.flatMap((r) => r.photos);
  return {
    rows: total,
    valid: rows.length,
    problems: problems.length,
    national: rows.filter((r) => r.scope === 'national').length,
    chapter: rows.filter((r) => r.scope === 'chapter').length,
    monthPrecision: rows.filter((r) => r.datePrecision === 'month').length,
    restricted: rows.filter((r) => r.restricted).length,
    photoRefs: refs.length,
    images: refs.filter((p) => p.kind === 'image').length,
    skippedNonImages: refs.filter((p) => p.kind === 'skipped').length,
  };
}

/** Opens every image of the valid rows and reports the ones that are missing or unreadable (row and field only). */
async function checkPhotoFiles(rows: PastEventRow[], dir: string): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const r of rows) {
    for (const photo of r.photos) {
      if (photo.kind !== 'image') continue;
      let bytes: Buffer;
      try {
        bytes = await readUnder(dir, photo.source);
      } catch {
        problems.push({ row: r.row, code: 'photo_file_missing', field: 'photos' });
        continue;
      }
      if (!(await isReadableImage(bytes)))
        problems.push({ row: r.row, code: 'photo_unreadable', field: 'photos' });
    }
  }
  return problems;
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
  if (!values.csv) throw new ImportAbort('Arguments are missing', ['--csv']);
  if (apply) {
    const missing = [
      values['photos-dir'] ? '' : '--photos-dir',
      values['actor-email'] ? '' : '--actor-email',
      values['organizer-user-id'] ? '' : '--organizer-user-id',
      values['confirm-project'] ? '' : '--confirm-project',
    ].filter(Boolean);
    if (missing.length > 0) throw new ImportAbort('--apply needs every guard', missing);
    if (!UUID.test(values['organizer-user-id'] as string))
      throw new ImportAbort('--organizer-user-id is not a uuid');
  }

  const chapterCodes = deps.chapterCodes ?? readChapterCodes();
  const parsed = parseEvents(readFileSync(values.csv, 'utf8'), chapterCodes);
  const problems = [...parsed.problems];
  const photosDir = values['photos-dir'];
  if (photosDir) problems.push(...(await checkPhotoFiles(parsed.rows, photosDir)));
  const counts = summarise(parsed.rows, parsed.total, problems);

  log(`CSV: ${counts.rows} rows, ${counts.valid} valid.`);
  log(
    `Scope: ${counts.national} national, ${counts.chapter} chapter (codes mapped against the chapter list).`,
  );
  log(`Month precision: ${counts.monthPrecision}. Restricted: ${counts.restricted}.`);
  log(
    `Photos: ${counts.photoRefs} references, ${counts.images} images, ${counts.skippedNonImages} skipped as non-images` +
      `${photosDir ? ' (files checked)' : ' (files not checked: no --photos-dir)'}.`,
  );
  log(`Problems: ${problems.length}.`);
  for (const p of problems) log(`  row ${p.row}: ${p.code}${p.field ? ` (${p.field})` : ''}`);

  if (!apply) {
    log('Dry run: no network call was made and nothing was written.');
    return { exitCode: problems.length === 0 ? 0 : 1, counts, problems };
  }
  if (problems.length > 0)
    throw new ImportAbort('Fix the problems before --apply: nothing was written');

  const env = readServiceEnv(deps.env);
  if (projectRef(env.url) !== values['confirm-project']) {
    throw new ImportAbort(
      '--confirm-project does not match the project in SUPABASE_URL: nothing was written',
    );
  }
  const client = deps.client ?? createEventsClient(env);
  const actor = await client.resolveActor(values['actor-email'] as string);
  const organizerId = values['organizer-user-id'] as string;

  const totals = { created: 0, updated: 0, unchanged: 0, uploaded: 0 };
  for (let i = 0; i < parsed.rows.length; i += BATCH_SIZE) {
    const batch = parsed.rows.slice(i, i + BATCH_SIZE);
    const events = [];
    for (const row of batch) {
      const id = eventIdFor(row.importKey);
      const paths: string[] = [];
      for (const photo of row.photos) {
        if (photo.kind !== 'image') continue;
        const bytes = await toJpegUnderLimit(await readUnder(photosDir as string, photo.source));
        const target = photoPath(id, paths.length + 1);
        await client.upload(target, bytes);
        paths.push(target);
        totals.uploaded += 1;
      }
      events.push(toPayload(row, id, paths));
    }
    const result = (await client.rpc('service_event_import', {
      p: { organizerId, events },
      p_actor: actor,
    })) as Record<string, unknown> | null;
    const n = (key: string) => (typeof result?.[key] === 'number' ? (result[key] as number) : 0);
    totals.created += n('created');
    totals.updated += n('updated');
    totals.unchanged += n('unchanged');
  }
  log(
    `Applied: ${totals.created} created, ${totals.updated} updated, ${totals.unchanged} unchanged, ${totals.uploaded} photos uploaded.`,
  );
  return { exitCode: 0, counts, problems, applied: totals };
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
