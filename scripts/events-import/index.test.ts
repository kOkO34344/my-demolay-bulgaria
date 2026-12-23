import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { EventsClient } from './client.ts';
import { main, run, type RunDeps } from './index.ts';
import { ImportAbort } from './parse.ts';

const CSV = path.join(import.meta.dirname, 'fixtures/past-events.csv');
const book = { codes: { '066033': {}, '066036': {} } };
const ORGANIZER = '11111111-1111-4111-8111-111111111111';
const tmpDirs: string[] = [];

afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let photos = '';
beforeAll(async () => {
  photos = mkdtempSync(path.join(os.tmpdir(), 'events-import-photos-'));
  const picture = (w: number, h: number, ext: 'jpeg' | 'png') =>
    sharp({ create: { width: w, height: h, channels: 3, background: '#2255aa' } })
      [ext]()
      .toBuffer();
  mkdirSync(path.join(photos, 'a'));
  mkdirSync(path.join(photos, 'b'));
  mkdirSync(path.join(photos, 'c'));
  writeFileSync(path.join(photos, 'a/one.jpg'), await picture(2600, 1300, 'jpeg'));
  writeFileSync(path.join(photos, 'a/two.jpeg'), await picture(100, 100, 'jpeg'));
  writeFileSync(path.join(photos, 'b/camp.png'), await picture(300, 200, 'png'));
  writeFileSync(path.join(photos, 'b/list.pdf'), '%PDF-1.4 fictional');
});

afterAll(() => rmSync(photos, { recursive: true, force: true }));

function deps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = [];
  return { log: (l) => lines.push(l), env: {}, chapterCodes: book, ...over, lines };
}

/** An in-memory fake of the service client: upsert by import key, photos by path. */
function fakeClient() {
  const events = new Map<string, string>();
  const objects = new Map<string, number>();
  const calls: Array<{ fn: string; size: number }> = [];
  const client: EventsClient = {
    resolveActor: () => Promise.resolve('22222222-2222-4222-8222-222222222222'),
    upload: (p, bytes) => {
      objects.set(p, bytes.length);
      return Promise.resolve();
    },
    rpc: (fn, args) => {
      const p = args.p as { events: Array<{ importKey: string }> };
      calls.push({ fn, size: p.events.length });
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      for (const e of p.events) {
        const snapshot = JSON.stringify(e);
        if (!events.has(e.importKey)) created += 1;
        else if (events.get(e.importKey) !== snapshot) updated += 1;
        else unchanged += 1;
        events.set(e.importKey, snapshot);
      }
      return Promise.resolve({ created, updated, unchanged });
    },
  };
  return { client, events, objects, calls };
}

const applyArgs = [
  '--csv',
  CSV,
  '--apply',
  '--actor-email',
  'admin@example.org',
  '--organizer-user-id',
  ORGANIZER,
  '--confirm-project',
  'local',
];
const env = { SUPABASE_URL: 'http://local:54321', SUPABASE_SERVICE_ROLE_KEY: 'test-key' };

describe('dry run', () => {
  it('prints counts and no problems for the fixture, without any client', async () => {
    const d = deps();
    const result = await run(['--csv', CSV], d);
    expect(result.exitCode).toBe(0);
    expect(result.counts).toMatchObject({
      rows: 5,
      valid: 5,
      problems: 0,
      national: 3,
      chapter: 2,
      monthPrecision: 1,
      restricted: 1,
      photoRefs: 4,
      images: 3,
      skippedNonImages: 1,
    });
    expect(d.lines.join('\n')).toContain('no network call was made');
  });

  it('checks the photo files when a folder is given', async () => {
    const result = await run(['--csv', CSV, '--photos-dir', photos, '--dry-run'], deps());
    expect(result.exitCode).toBe(0);
    expect(result.problems).toEqual([]);
  });

  it('reports a missing or unreadable photo by row', async () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), 'events-import-empty-'));
    tmpDirs.push(empty);
    mkdirSync(path.join(empty, 'a'));
    writeFileSync(path.join(empty, 'a/one.jpg'), 'not an image');
    const d = deps();
    const result = await run(['--csv', CSV, '--photos-dir', empty], d);
    expect(result.exitCode).toBe(1);
    expect(result.problems.map((p) => `${p.row}:${p.code}`)).toEqual([
      '1:photo_unreadable',
      '1:photo_file_missing',
      '2:photo_file_missing',
    ]);
    const output = d.lines.join('\n');
    expect(output).not.toContain('fx-001');
    expect(output).not.toMatch(/[А-Яа-я]/);
  });

  it('never prints a key, a title or a place', async () => {
    const d = deps();
    await run(['--csv', CSV], d);
    expect(d.lines.join('\n')).not.toMatch(/fx-0|[А-Яа-я]|066033/);
  });

  it('refuses a bad command line', async () => {
    await expect(run([], deps())).rejects.toThrow(ImportAbort);
    await expect(run(['--csv', CSV, '--nope'], deps())).rejects.toThrow(ImportAbort);
    await expect(run(['--csv', CSV, '--apply', '--dry-run'], deps())).rejects.toThrow(/exclude/);
  });

  it('main returns 1 for an abort and 0 for a clean run', async () => {
    expect(await main(['--csv', CSV])).toBe(0);
    expect(await main([])).toBe(1);
  });
});

describe('apply', () => {
  it('needs every guard, the environment and a matching project reference', async () => {
    await expect(run(['--csv', CSV, '--apply'], deps({ env }))).rejects.toThrow(/every guard/);
    const full = [...applyArgs, '--photos-dir', photos];
    await expect(run(full, deps({ env: {} }))).rejects.toThrow(/Environment/);
    await expect(
      run(
        full.map((a) => (a === 'local' ? 'other' : a)),
        deps({ env }),
      ),
    ).rejects.toThrow(/confirm-project/);
    await expect(
      run(
        full.map((a) => (a === ORGANIZER ? 'not-a-uuid' : a)),
        deps({ env }),
      ),
    ).rejects.toThrow(/uuid/);
  });

  it('refuses while a problem remains and writes nothing', async () => {
    const fake = fakeClient();
    const empty = mkdtempSync(path.join(os.tmpdir(), 'events-import-empty-'));
    tmpDirs.push(empty);
    await expect(
      run([...applyArgs, '--photos-dir', empty], deps({ env, client: fake.client })),
    ).rejects.toThrow(/Fix the problems/);
    expect(fake.calls).toEqual([]);
    expect(fake.objects.size).toBe(0);
  });

  it('refuses a restricted row that lists photos and writes nothing', async () => {
    const fake = fakeClient();
    const csvPath = path.join(photos, 'restricted-with-photo.csv');
    writeFileSync(
      csvPath,
      readFileSync(CSV, 'utf8').replace(/(fx-004,.*?Измислен град,),yes/u, '$1a/one.jpg,yes'),
    );
    const args = applyArgs.map((a) => (a === CSV ? csvPath : a));
    await expect(
      run([...args, '--photos-dir', photos], deps({ env, client: fake.client })),
    ).rejects.toThrow(/Fix the problems/);
    expect(fake.calls).toEqual([]);
  });

  it('uploads resized JPEGs at fixed paths and is idempotent', async () => {
    const fake = fakeClient();
    const first = await run(
      [...applyArgs, '--photos-dir', photos],
      deps({ env, client: fake.client }),
    );
    expect(first.applied).toEqual({ created: 5, updated: 0, unchanged: 0, uploaded: 3 });
    expect(
      [...fake.objects.keys()].every((p) => /^events\/[0-9a-f-]{36}\/[1-9]\.jpg$/.test(p)),
    ).toBe(true);
    expect([...fake.objects.values()].every((n) => n <= 2_000_000)).toBe(true);

    const second = await run(
      [...applyArgs, '--photos-dir', photos],
      deps({ env, client: fake.client }),
    );
    expect(second.applied).toEqual({ created: 0, updated: 0, unchanged: 5, uploaded: 3 });
    expect(fake.objects.size).toBe(3);
    expect(fake.events.size).toBe(5);
  });

  it('sends the restricted event without a summary and the skipped PDF nowhere', async () => {
    const fake = fakeClient();
    await run([...applyArgs, '--photos-dir', photos], deps({ env, client: fake.client }));
    const sent = [...fake.events.values()].map(
      (s) =>
        JSON.parse(s) as {
          importKey: string;
          restricted: boolean;
          summaryEn: string;
          photos: unknown[];
        },
    );
    const restricted = sent.find((e) => e.importKey === 'fx-004');
    expect(restricted).toMatchObject({ restricted: true, summaryEn: '' });
    expect(sent.find((e) => e.importKey === 'fx-002')?.photos).toHaveLength(1);
  });
});
