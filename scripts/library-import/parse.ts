import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

import { parseCsv } from '../../apps/member/src/domain/rules/csvRead.ts';
import { ImportAbort, uuidV5 } from '../events-import/parse.ts';
import {
  BLOCKED_FOLDERS,
  CATEGORIES,
  FILE_TYPES,
  LANGUAGES,
  LIMITS,
  OPTIONAL_COLUMNS,
  REQUIRED_COLUMNS,
  VISIBILITIES,
  type Category,
  type FileType,
  type Language,
  type ManifestRow,
  type ParseResult,
  type PlannedRow,
  type Problem,
  type ResourcePayload,
  type Visibility,
} from './types.ts';

export { ImportAbort };

/** Fixed namespace: the same import key always gives the same resource id, so object paths are known before the insert. */
const NAMESPACE = '3c8e1f57-9a24-4b6d-8d03-71e5b2a96c40';

export function resourceIdFor(importKey: string): string {
  return uuidV5(importKey, NAMESPACE);
}

/** The object path, in the shape `begin_resource_upload` makes: changed bytes give a new path, same bytes the same one. */
export function objectPath(id: string, checksum: string, fileType: FileType): string {
  return `national/${id}/${checksum.slice(0, 16)}.${fileType}`;
}

// --- the safety guard -----------------------------------------------------------------------------------------

function segments(p: string): string[] {
  return p.split(/[\\/]+/).filter((s) => s !== '');
}

/** True when any folder (or file) name of the path is one of the blocked folders, in any letter case. */
export function hasBlockedFolder(p: string): boolean {
  const blocked = new Set<string>(BLOCKED_FOLDERS);
  return segments(p).some((s) => blocked.has(s.trim().toLowerCase()));
}

/** A relative path with no parent segments and no drive or root. */
export function isSafeRelative(file: string): boolean {
  if (file === '' || file.startsWith('/') || file.startsWith('\\') || /^[A-Za-z]:/.test(file))
    return false;
  return !file.split(/[\\/]/).some((part) => part === '..' || part === '' || part === '.');
}

function extensionOf(file: string): string {
  const i = file.lastIndexOf('.');
  return i < 0 ? '' : file.slice(i).toLowerCase();
}

export function fileTypeOf(file: string): FileType | null {
  const ext = extensionOf(file);
  for (const [type, def] of Object.entries(FILE_TYPES)) {
    if ((def.exts as readonly string[]).includes(ext)) return type as FileType;
  }
  return null;
}

// --- the manifest ---------------------------------------------------------------------------------------------

interface Table {
  names: string[];
  records: Array<Record<string, string>>;
}

function readTable(text: string, format: 'csv' | 'json'): Table {
  if (format === 'json') {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new ImportAbort('The manifest is not valid JSON');
    }
    const list = Array.isArray(data)
      ? (data as unknown[])
      : data &&
          typeof data === 'object' &&
          Array.isArray((data as { resources?: unknown }).resources)
        ? (data as { resources: unknown[] }).resources
        : null;
    if (!list)
      throw new ImportAbort('The JSON manifest must be an array or { "resources": [...] }');
    const records = list.map((item) => {
      const out: Record<string, string> = {};
      if (item && typeof item === 'object') {
        for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
          out[k.trim()] =
            typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v);
        }
      }
      return out;
    });
    return { names: [...new Set(records.flatMap((r) => Object.keys(r)))], records };
  }
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  const header = rows[0];
  if (!header) throw new ImportAbort('The manifest is empty');
  const names = header.fields.map((f) => f.trim());
  const records = rows.slice(1).map((record) => {
    const out: Record<string, string> = {};
    names.forEach((n, i) => {
      out[n] = record.fields[i] ?? '';
    });
    return out;
  });
  return { names, records };
}

/** Reads and validates the manifest text. No network, no file access. */
export function parseManifest(text: string, format: 'csv' | 'json'): ParseResult {
  const { names, records } = readTable(text, format);
  const missing = REQUIRED_COLUMNS.filter((c) => !names.includes(c));
  if (missing.length > 0)
    throw new ImportAbort('Columns are missing from the manifest', [...missing]);
  const unknown = names.filter(
    (n) =>
      !(REQUIRED_COLUMNS as readonly string[]).includes(n) &&
      !(OPTIONAL_COLUMNS as readonly string[]).includes(n),
  );
  if (unknown.length > 0) throw new ImportAbort('Unknown columns in the manifest', unknown);

  const rows: ManifestRow[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();
  records.forEach((record, i) => {
    const row = i + 1;
    const cell = (name: string): string => (record[name] ?? '').trim();
    const before = problems.length;
    const bad = (code: string, field: string) => problems.push({ row, code, field });

    const importKey = cell('import_key');
    if (importKey === '') bad('missing', 'import_key');
    else if (importKey.length > LIMITS.importKey) bad('too_long', 'import_key');
    else if (seen.has(importKey)) bad('duplicate', 'import_key');
    else seen.add(importKey);

    const file = cell('file');
    let fileType: FileType | null = null;
    let fileName = '';
    if (file === '') bad('missing', 'file');
    else if (!isSafeRelative(file)) bad('unsafe_path', 'file');
    else if (hasBlockedFolder(file)) bad('restricted_folder', 'file');
    else {
      fileType = fileTypeOf(file);
      fileName = segments(file).at(-1) ?? '';
      if (fileType === null) bad('unsupported_file_type', 'file');
      // eslint-disable-next-line no-control-regex -- the database rejects control characters in a file name
      else if (fileName.length > LIMITS.fileName || /[\u0000-\u001f\u007f]/.test(fileName))
        bad('file_name_invalid', 'file');
    }

    const titleBg = cell('title_bg');
    const titleEn = cell('title_en');
    if (titleBg === '' && titleEn === '') bad('missing', 'title_bg');
    if (titleBg.length > LIMITS.title) bad('too_long', 'title_bg');
    if (titleEn.length > LIMITS.title) bad('too_long', 'title_en');
    const descriptionBg = cell('description_bg');
    const descriptionEn = cell('description_en');
    if (descriptionBg.length > LIMITS.description) bad('too_long', 'description_bg');
    if (descriptionEn.length > LIMITS.description) bad('too_long', 'description_en');

    const category = cell('category');
    if (!(CATEGORIES as readonly string[]).includes(category)) bad('unknown_value', 'category');

    const languageCell = cell('language');
    let language: Language =
      titleBg !== '' && titleEn !== '' ? 'both' : titleBg !== '' ? 'bg' : 'en';
    if (languageCell !== '') {
      if ((LANGUAGES as readonly string[]).includes(languageCell))
        language = languageCell as Language;
      else bad('unknown_value', 'language');
    }
    const visibility = cell('visibility') || 'all_members';
    if (!(VISIBILITIES as readonly string[]).includes(visibility))
      bad('unknown_value', 'visibility');
    const version = cell('version') || '1.0';
    if (!/^\d{1,3}(\.\d{1,3}){0,2}$/.test(version)) bad('invalid_format', 'version');

    if (category === 'rituals' && fileType !== null && fileType !== 'pdf')
      bad('ritual_not_pdf', 'file');

    if (problems.length === before && fileType !== null) {
      rows.push({
        row,
        importKey,
        file,
        fileName,
        fileType,
        titleBg,
        titleEn,
        descriptionBg,
        descriptionEn,
        category: category as Category,
        language,
        visibility: visibility as Visibility,
        version,
      });
    }
  });
  return { total: records.length, rows, problems };
}

// --- the files ------------------------------------------------------------------------------------------------

function magicOk(type: FileType, head: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((b, i) => head[i] === b);
  switch (type) {
    case 'pdf':
      return head.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'zip':
      return starts(0x50, 0x4b);
    case 'png':
      return starts(0x89, 0x50, 0x4e, 0x47);
    case 'jpg':
      return starts(0xff, 0xd8);
    default:
      return true;
  }
}

/**
 * Resolves one manifest file under `root`, refusing a blocked folder in the listed path AND in the real path (so a
 * symlink into a blocked folder is refused too), then returns its size, digest and object path. Nothing is read
 * before the guard has passed. Problems carry the row and a code only.
 */
export async function planFile(
  root: string,
  row: ManifestRow,
  digest: (file: string) => Promise<{ sha256: string; head: Buffer }>,
): Promise<{ plan: PlannedRow } | { problem: Problem }> {
  const fail = (code: string) => ({ problem: { row: row.row, code, field: 'file' } as Problem });
  if (!isSafeRelative(row.file)) return fail('unsafe_path');
  if (hasBlockedFolder(row.file)) return fail('restricted_folder');
  const base = path.resolve(root);
  const target = path.resolve(base, row.file);
  if (!target.startsWith(base + path.sep)) return fail('unsafe_path');
  let real: string;
  let realBase: string;
  try {
    realBase = await realpath(base);
    real = await realpath(target);
  } catch {
    return fail('file_missing');
  }
  if (!real.startsWith(realBase + path.sep)) return fail('unsafe_path');
  if (hasBlockedFolder(path.relative(realBase, real))) return fail('restricted_folder');
  const info = await lstat(real).catch(() => null);
  if (!info?.isFile()) return fail('file_missing');
  if (info.size < 1) return fail('file_empty');
  const max = row.category === 'rituals' ? LIMITS.ritualBytes : LIMITS.fileBytes;
  if (info.size > max) return fail('file_too_large');
  const { sha256, head } = await digest(real);
  if (!magicOk(row.fileType, head)) return fail('content_mismatch');
  const id = resourceIdFor(row.importKey);
  return {
    plan: {
      ...row,
      id,
      size: info.size,
      checksum: sha256,
      path: objectPath(id, sha256, row.fileType),
    },
  };
}

export function toPayload(row: PlannedRow): ResourcePayload {
  return {
    id: row.id,
    importKey: row.importKey,
    titleBg: row.titleBg,
    titleEn: row.titleEn,
    descriptionBg: row.descriptionBg,
    descriptionEn: row.descriptionEn,
    category: row.category,
    language: row.language,
    visibility: row.visibility,
    version: row.version,
    fileName: row.fileName,
    fileType: row.fileType,
    fileSize: row.size,
    checksum: row.checksum,
    path: row.path,
  };
}
