export const CATEGORIES = [
  'new_members',
  'meetings',
  'events',
  'policies',
  'leadership',
  'rituals',
  'forms',
  'branding',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const LANGUAGES = ['en', 'bg', 'both'] as const;
export type Language = (typeof LANGUAGES)[number];

/** `all_members`: everyone who may read the library. `leadership`: only holders of post or event creation rights. */
export const VISIBILITIES = ['all_members', 'leadership'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** Required manifest columns. The others (OPTIONAL_COLUMNS) may be absent or empty. */
export const REQUIRED_COLUMNS = ['import_key', 'file', 'title_bg', 'title_en', 'category'] as const;
export const OPTIONAL_COLUMNS = [
  'description_bg',
  'description_en',
  'language',
  'visibility',
  'version',
] as const;

/** The file types of the resources table, with the content type the bucket and `resource_mime_ok` accept. */
export const FILE_TYPES = {
  pdf: { exts: ['.pdf'], mime: 'application/pdf' },
  docx: {
    exts: ['.docx'],
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xlsx: {
    exts: ['.xlsx'],
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  pptx: {
    exts: ['.pptx'],
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  png: { exts: ['.png'], mime: 'image/png' },
  jpg: { exts: ['.jpg', '.jpeg'], mime: 'image/jpeg' },
  svg: { exts: ['.svg'], mime: 'image/svg+xml' },
  zip: { exts: ['.zip'], mime: 'application/zip' },
  mp4: { exts: ['.mp4'], mime: 'video/mp4' },
  txt: { exts: ['.txt'], mime: 'text/plain' },
} as const;
export type FileType = keyof typeof FILE_TYPES;

/** Same limits as the database and the bucket. */
export const LIMITS = {
  title: 160,
  description: 5000,
  fileName: 200,
  fileBytes: 524_288_000,
  /** The download function watermarks a ritual in memory and refuses a larger one. */
  ritualBytes: 15 * 1024 * 1024,
  importKey: 200,
  /** `service_resource_import` takes at most 25 resources per call. */
  batch: 25,
} as const;

/** Folders that never enter the library, whatever the manifest says (compared case-insensitively). */
export const BLOCKED_FOLDERS = ['4-ritual-restricted', '5-personal-data'] as const;

export interface Problem {
  row: number;
  code: string;
  field?: string;
}

/** One validated manifest row; the file is not read yet. */
export interface ManifestRow {
  row: number;
  importKey: string;
  file: string;
  fileName: string;
  fileType: FileType;
  titleBg: string;
  titleEn: string;
  descriptionBg: string;
  descriptionEn: string;
  category: Category;
  language: Language;
  visibility: Visibility;
  version: string;
}

export interface ParseResult {
  total: number;
  rows: ManifestRow[];
  problems: Problem[];
}

/** A row with its file read: id, size, digest and the object path. */
export interface PlannedRow extends ManifestRow {
  id: string;
  size: number;
  checksum: string;
  path: string;
}

/** The payload of one resource for `service_resource_import`. */
export interface ResourcePayload {
  id: string;
  importKey: string;
  titleBg: string;
  titleEn: string;
  descriptionBg: string;
  descriptionEn: string;
  category: Category;
  language: Language;
  visibility: Visibility;
  version: string;
  fileName: string;
  fileType: FileType;
  fileSize: number;
  checksum: string;
  path: string;
}
