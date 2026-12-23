export const CATEGORIES = [
  'meeting',
  'ceremony',
  'service',
  'social',
  'education',
  'sports',
  'conference',
  'fundraiser',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** The columns of the past-events CSV, in the order the importer documents them. */
export const COLUMNS = [
  'import_key',
  'title_bg',
  'summary_en',
  'starts_on',
  'start_time',
  'ends_on',
  'date_assumed',
  'scope',
  'chapter_code',
  'category',
  'location_bg',
  'city_bg',
  'photos',
  'restricted',
  'source_kind',
] as const;

export interface PhotoRef {
  /** The path as written in the CSV, relative to the photos folder. */
  source: string;
  kind: 'image' | 'skipped';
}

export interface PastEventRow {
  /** 1-based data row (the header is row 0). Reported instead of any content. */
  row: number;
  importKey: string;
  titleBg: string;
  summaryEn: string;
  startsOn: string;
  startTime: string;
  endsOn: string;
  datePrecision: 'exact' | 'month';
  scope: 'national' | 'chapter';
  chapterCode: string;
  category: Category;
  locationBg: string;
  cityBg: string;
  photos: PhotoRef[];
  restricted: boolean;
  sourceKind: string;
}

/** A problem names the row and the field, never the cell value. */
export interface Problem {
  row: number;
  code: string;
  field?: string;
}

export interface ParseResult {
  rows: PastEventRow[];
  problems: Problem[];
  /** Rows read, valid or not. */
  total: number;
}

export interface PhotoPayload {
  path: string;
  position: number;
  captionBg?: string;
  captionEn?: string;
}

/** One entry of `service_event_import`'s `events` array. */
export interface EventPayload {
  id: string;
  importKey: string;
  scope: 'national' | 'chapter';
  chapterCode?: string;
  category: Category;
  titleBg: string;
  summaryEn: string;
  startsOn: string;
  startTime: string;
  endsOn: string;
  datePrecision: 'exact' | 'month';
  locationBg: string;
  cityBg: string;
  restricted: boolean;
  photos: PhotoPayload[];
}
