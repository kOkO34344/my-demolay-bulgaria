import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { LibraryClient } from './client.ts';
import { main, run, type RunDeps } from './index.ts';
import { ImportAbort } from './parse.ts';

// Tiny generated files with fictional content only.
const PDF = (tag: string) => Buffer.from(`%PDF-1.4\n% fictional ${tag}\n%%EOF\n`);
const DOCX = (tag: string) =>
  Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(tag)]);

const HEADER =
  'import_key,file,title_bg,title_en,description_bg,description_en,category,language,visibility,version';
let dir = '';
let files = '';
let manifest = '';

function write(rel: string, bytes: Buffer): void {
  const target = path.join(files, rel);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

function setManifest(...lines: string[]): void {
  writeFileSync(manifest, [HEADER, ...lines].join('\n'));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'library-import-'));
  files = path.join(dir, 'files');
  manifest = path.join(dir, 'manifest.csv');
  mkdirSync(files);
  write('forms/sheet.pdf', PDF('sheet'));
  write('guides/guide.docx', DOCX('guide'));
  write('rituals/fictional-ritual.pdf', PDF('ritual'));
  setManifest(
    'lib-1,forms/sheet.pdf,Примерен лист,Sample sheet,Описание,Description,forms,,all_members,1.0',
    'lib-2,guides/guide.docx,Ръководство,Guide,,,new_members,,leadership,2.1',
    'lib-3,rituals/fictional-ritual.pdf,Измислен ритуал,,,,rituals,,,',
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function deps(over: Partial<RunDeps> = {}): RunDeps & { lines: string[] } {
  const lines: string[] = [];
  return { log: (l) => lines.push(l), env: {}, ...over, lines };
}

/** An in-memory fake of the service client: objects by path, resources upserted by import key. */
function fakeClient() {
  const objects = new Map<string, { size: number; contentType: string }>();
  const rows = new Map<string, string>();
  const calls: Array<{ fn: string; size: number }> = [];
  const client: LibraryClient = {
    resolveActor: () => Promise.resolve('22222222-2222-4222-8222-222222222222'),
    exists: (p) => Promise.resolve(objects.has(p)),
    upload: (p, bytes, contentType) => {
      objects.set(p, { size: bytes.length, contentType });
      return Promise.resolve();
    },
    rpc: (fn, args) => {
      const p = args.p as { resources: Array<{ importKey: string; path: string }> };
      calls.push({ fn, size: p.resources.length });
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      for (const r of p.resources) {
        if (!objects.has(r.path)) throw new ImportAbort('object missing before the insert');
        const snapshot = JSON.stringify(r);
        if (!rows.has(r.importKey)) created += 1;
        else if (rows.get(r.importKey) !== snapshot) updated += 1;
        else unchanged += 1;
        rows.set(r.importKey, snapshot);
      }
      return Promise.resolve({ created, updated, unchanged });
    },
  };
  return { client, objects, rows, calls };
}

const env = { SUPABASE_URL: 'http://local:54321', SUPABASE_SERVICE_ROLE_KEY: 'test-key' };
const applyArgs = () => [
  '--manifest',
  manifest,
  '--files-dir',
  files,
  '--apply',
  '--actor-email',
  'admin@example.org',
  '--confirm-project',
  'local',
];

describe('dry run', () => {
  it('prints counts and the plan, and contacts nothing', async () => {
    const d = deps();
    const result = await run(['--manifest', manifest, '--files-dir', files], d);
    expect(result.exitCode).toBe(0);
    expect(result.counts).toMatchObject({ rows: 3, valid: 3, planned: 3, problems: 0 });
    expect(result.counts.byCategory).toEqual({ forms: 1, new_members: 1, rituals: 1 });
    const out = d.lines.join('\n');
    expect(out).toContain('no network call was made');
    expect(out).toMatch(/lib-1 \| Примерен лист \| national\/[0-9a-f-]{36}\/[0-9a-f]{16}\.pdf/);
    expect(out).not.toContain('fictional sheet');
    expect(out).not.toContain('%PDF');
  });

  it('fails the exit code on a problem and names row, code and field only', async () => {
    setManifest(
      'lib-1,forms/missing.pdf,Заглавие,Title,,,forms,,,',
      'lib-2,forms/sheet.pdf,А,B,,,nope,,,',
    );
    const d = deps();
    const result = await run(['--manifest', manifest, '--files-dir', files], d);
    expect(result.exitCode).toBe(1);
    expect(d.lines.join('\n')).toContain('row 1: file_missing (file)');
    expect(d.lines.join('\n')).toContain('row 2: unknown_value (category)');
  });

  it('refuses a bad command line', async () => {
    await expect(run([], deps())).rejects.toThrow(ImportAbort);
    await expect(run(['--manifest', manifest], deps())).rejects.toThrow(/missing/);
    await expect(
      run(['--manifest', manifest, '--files-dir', files, '--nope'], deps()),
    ).rejects.toThrow(ImportAbort);
    await expect(run([...applyArgs(), '--dry-run'], deps())).rejects.toThrow(/exclude/);
  });

  it('refuses a file whose content does not match its type', async () => {
    write('forms/sheet.pdf', Buffer.from('not a pdf'));
    const result = await run(['--manifest', manifest, '--files-dir', files], deps());
    expect(result.problems).toContainEqual({ row: 1, code: 'content_mismatch', field: 'file' });
  });

  it('refuses an empty file and a path that leaves the folder', async () => {
    write('forms/empty.pdf', Buffer.alloc(0));
    setManifest('a,forms/empty.pdf,А,B,,,forms,,,', 'b,../outside.pdf,А,B,,,forms,,,');
    const result = await run(['--manifest', manifest, '--files-dir', files], deps());
    expect(result.problems.map((p) => `${p.row}:${p.code}`)).toEqual([
      '1:file_empty',
      '2:unsafe_path',
    ]);
  });
});

describe('safety guard', () => {
  const cases = [
    '4-ritual-restricted/one.pdf',
    '4-Ritual-Restricted/one.pdf',
    '5-personal-data/one.pdf',
    'forms/5-PERSONAL-DATA/nested/one.pdf',
    'forms\\4-ritual-restricted\\one.pdf',
  ];

  it.each(cases)('refuses %s even though the manifest lists it', async (rel) => {
    write(rel.replaceAll('\\', '/'), PDF('blocked'));
    setManifest(`lib-x,${rel},Заглавие,Title,,,forms,,,`);
    const d = deps();
    const result = await run(['--manifest', manifest, '--files-dir', files], d);
    expect(result.exitCode).toBe(1);
    expect(result.plan).toEqual([]);
    expect(result.problems).toEqual([{ row: 1, code: 'restricted_folder', field: 'file' }]);
  });

  it('refuses --apply and uploads nothing for a listed restricted file', async () => {
    write('4-ritual-restricted/one.pdf', PDF('blocked'));
    setManifest(
      'lib-1,forms/sheet.pdf,А,B,,,forms,,,',
      'lib-x,4-ritual-restricted/one.pdf,А,B,,,forms,,,',
    );
    const fake = fakeClient();
    await expect(run(applyArgs(), deps({ env, client: fake.client }))).rejects.toThrow(
      /Fix the problems/,
    );
    expect(fake.objects.size).toBe(0);
    expect(fake.calls).toEqual([]);
  });

  it('refuses a symlink that points into a restricted folder', async () => {
    write('5-personal-data/secret.pdf', PDF('blocked'));
    mkdirSync(path.join(files, 'links'));
    symlinkSync(
      path.join(files, '5-personal-data/secret.pdf'),
      path.join(files, 'links/innocent.pdf'),
    );
    setManifest('lib-x,links/innocent.pdf,А,B,,,forms,,,');
    const result = await run(['--manifest', manifest, '--files-dir', files], deps());
    expect(result.plan).toEqual([]);
    expect(result.problems).toEqual([{ row: 1, code: 'restricted_folder', field: 'file' }]);
  });

  it('refuses a symlink that leaves the files folder', async () => {
    const outside = path.join(dir, 'outside.pdf');
    writeFileSync(outside, PDF('outside'));
    symlinkSync(outside, path.join(files, 'forms/out.pdf'));
    setManifest('lib-x,forms/out.pdf,А,B,,,forms,,,');
    const result = await run(['--manifest', manifest, '--files-dir', files], deps());
    expect(result.problems).toEqual([{ row: 1, code: 'unsafe_path', field: 'file' }]);
  });

  it('refuses a --files-dir that is itself inside a restricted folder', async () => {
    const inner = path.join(dir, '4-Ritual-Restricted', 'docs');
    mkdirSync(inner, { recursive: true });
    writeFileSync(path.join(inner, 'a.pdf'), PDF('a'));
    setManifest('lib-x,a.pdf,А,B,,,forms,,,');
    await expect(run(['--manifest', manifest, '--files-dir', inner], deps())).rejects.toThrow(
      /restricted folder/,
    );
  });
});

describe('apply', () => {
  it('needs every guard', async () => {
    await expect(
      run(['--manifest', manifest, '--files-dir', files, '--apply'], deps({ env })),
    ).rejects.toThrow(/every guard/);
  });

  it('refuses a project ref that does not match the URL', async () => {
    const args = applyArgs();
    args[args.indexOf('local')] = 'other';
    const fake = fakeClient();
    await expect(run(args, deps({ env, client: fake.client }))).rejects.toThrow(/confirm-project/);
    expect(fake.objects.size).toBe(0);
  });

  it('refuses when the environment is missing', async () => {
    await expect(run(applyArgs(), deps({ env: {} }))).rejects.toThrow(/Environment variables/);
  });

  it('uploads with the right content type, writes the rows and is idempotent', async () => {
    const fake = fakeClient();
    const first = await run(applyArgs(), deps({ env, client: fake.client }));
    expect(first.applied).toEqual({ created: 3, updated: 0, unchanged: 0, uploaded: 3, reused: 0 });
    expect([...fake.objects.keys()].every((p) => p.startsWith('national/'))).toBe(true);
    expect([...fake.objects.values()].map((o) => o.contentType).sort()).toEqual([
      'application/pdf',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);

    const second = await run(applyArgs(), deps({ env, client: fake.client }));
    expect(second.applied).toEqual({
      created: 0,
      updated: 0,
      unchanged: 3,
      uploaded: 0,
      reused: 3,
    });
    expect(fake.rows.size).toBe(3);
    expect(fake.objects.size).toBe(3);
  });

  it('updates a changed row and uploads a changed file to a new path', async () => {
    const fake = fakeClient();
    await run(applyArgs(), deps({ env, client: fake.client }));
    write('forms/sheet.pdf', PDF('sheet, second edition'));
    setManifest(
      'lib-1,forms/sheet.pdf,Примерен лист,Sample sheet,Описание,Description,forms,,all_members,1.1',
      'lib-2,guides/guide.docx,Ръководство,Guide,,,new_members,,leadership,2.1',
      'lib-3,rituals/fictional-ritual.pdf,Измислен ритуал,,,,rituals,,,',
    );
    const again = await run(applyArgs(), deps({ env, client: fake.client }));
    expect(again.applied).toEqual({ created: 0, updated: 1, unchanged: 2, uploaded: 1, reused: 2 });
    expect(fake.objects.size).toBe(4);
  });

  it('sends batches of at most 25 and no file content in the payload', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      write(`bulk/f${i}.pdf`, PDF(`bulk ${i}`));
      lines.push(`bulk-${i},bulk/f${i}.pdf,Заглавие ${i},Title ${i},,,forms,,,`);
    }
    setManifest(...lines);
    const fake = fakeClient();
    await run(applyArgs(), deps({ env, client: fake.client }));
    expect(fake.calls.map((c) => c.size)).toEqual([25, 5]);
    const sent = JSON.stringify([...fake.rows.values()]);
    expect(sent).not.toContain('%PDF');
    expect(sent).not.toContain('fictional bulk');
  });

  it('refuses a manifest with problems before any call', async () => {
    setManifest('lib-1,forms/missing.pdf,А,B,,,forms,,,');
    const fake = fakeClient();
    await expect(run(applyArgs(), deps({ env, client: fake.client }))).rejects.toThrow(
      /Fix the problems/,
    );
    expect(fake.calls).toEqual([]);
  });
});

describe('main', () => {
  it('returns 1 and prints the reason on an abort', async () => {
    expect(await main([])).toBe(1);
  });

  it('reads a JSON manifest by extension', async () => {
    const json = path.join(dir, 'manifest.json');
    writeFileSync(
      json,
      JSON.stringify([
        {
          import_key: 'j1',
          file: 'forms/sheet.pdf',
          title_bg: 'А',
          title_en: 'A',
          category: 'forms',
        },
      ]),
    );
    const result = await run(['--manifest', json, '--files-dir', files], deps());
    expect(result.counts.planned).toBe(1);
    expect(readFileSync(json, 'utf8')).toContain('j1');
  });
});
