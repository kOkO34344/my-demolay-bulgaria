import { BootstrapAbort } from './client.ts';

/** The five real chapters: slug and registry code. Neither is personal data; both are in the migrations. */
export const REAL_CHAPTERS: Readonly<Record<string, string>> = {
  'sveta-sofia': '066033',
  'sv-anastasia': '066036',
  'kapitan-petko-voyvoda': '066037',
  'tsarevgrad-tarnov': '066038',
  'sv-arhangel-mihail': '066039',
};

interface Localised {
  en: string;
  bg: string;
}

export interface ChapterEntry {
  slug: string;
  code: string;
  /** The `p_input` of the database: the shape `create_chapter` takes. */
  input: Record<string, unknown>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function text(value: unknown, max: number, field: string, problems: string[], required = true) {
  if (value === undefined || value === null || value === '') {
    if (required) problems.push(`${field}: required`);
    return '';
  }
  if (typeof value !== 'string' || value.trim().length > max) {
    problems.push(`${field}: not text of at most ${max} characters`);
    return '';
  }
  return value.trim();
}

function localised(
  value: unknown,
  max: number,
  field: string,
  problems: string[],
  required = true,
): Localised {
  if (!isObject(value)) {
    if (required) problems.push(`${field}: required`);
    return { en: '', bg: '' };
  }
  return {
    en: text(value.en, max, `${field}.en`, problems, required),
    bg: text(value.bg, max, `${field}.bg`, problems, required),
  };
}

/**
 * Reads the private chapters file. Problems name a position and a field, never a value. Every entry must be one of
 * the five real chapters with its own registry code, so a typo cannot map a code to the wrong chapter.
 */
export function parseChaptersFile(source: string): ChapterEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch {
    throw new BootstrapAbort('The chapters file is not valid JSON');
  }
  const list = isObject(raw) ? raw.chapters : undefined;
  if (!Array.isArray(list) || list.length === 0) {
    throw new BootstrapAbort('The chapters file needs a non-empty "chapters" list');
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  const entries: ChapterEntry[] = [];
  list.forEach((item: unknown, index) => {
    const at = `chapters[${index}]`;
    if (!isObject(item)) {
      problems.push(`${at}: not an object`);
      return;
    }
    const slug = typeof item.slug === 'string' ? item.slug : '';
    const code = typeof item.code === 'string' ? item.code : '';
    const expected = REAL_CHAPTERS[slug];
    if (expected === undefined) {
      problems.push(`${at}.slug: not one of the five real chapters`);
      return;
    }
    if (code !== expected)
      problems.push(`${at}.code: does not match the registry code of its slug`);
    if (seen.has(slug)) problems.push(`${at}.slug: listed twice`);
    seen.add(slug);
    const name = localised(item.name, 120, `${at}.name`, problems);
    const city = localised(item.city, 80, `${at}.city`, problems);
    const description = localised(item.description, 2000, `${at}.description`, problems, false);
    const meeting = isObject(item.meeting) ? item.meeting : {};
    if (!isObject(item.meeting)) problems.push(`${at}.meeting: required`);
    const schedule = localised(meeting.schedule, 200, `${at}.meeting.schedule`, problems);
    const venue = localised(meeting.venue, 200, `${at}.meeting.venue`, problems);
    const address = localised(meeting.address, 300, `${at}.meeting.address`, problems, false);
    const notes = isObject(meeting.notes)
      ? localised(meeting.notes, 500, `${at}.meeting.notes`, problems, false)
      : null;
    const status = item.status === undefined ? 'active' : item.status;
    if (status !== 'active' && status !== 'inactive')
      problems.push(`${at}.status: active or inactive`);
    const foundedAt = item.foundedAt;
    if (foundedAt !== undefined && foundedAt !== null) {
      if (typeof foundedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(foundedAt)) {
        problems.push(`${at}.foundedAt: a date as YYYY-MM-DD`);
      }
    }
    entries.push({
      slug,
      code,
      input: {
        slug,
        name,
        city,
        status,
        description,
        ...(typeof foundedAt === 'string' ? { foundedAt } : {}),
        meeting: { schedule, venue, address, ...(notes ? { notes } : {}) },
      },
    });
  });
  if (problems.length > 0) throw new BootstrapAbort('The chapters file has problems', problems);
  return entries;
}
